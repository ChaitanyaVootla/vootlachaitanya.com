"""Narration for the talking head: audio plus the time of every word and phoneme.

Two ways to run it. Both write <id>.m4a and <id>.json into public/head/voice.

  python scripts/face/voice.py
      Speaks the lines below with Kokoro-82M (Apache 2.0) in a stock synthetic
      voice. The phoneme times are the durations the model itself used to make
      the sound, then nudged onto the edges you can see in the audio.

  python scripts/face/voice.py --recordings my-wavs
      Takes intro.wav, cue.wav and so on, read by a person from the same text,
      and finds the same times by forced alignment: a synthetic reading of the
      line is stretched onto the recording and carries its phonemes along. The
      person has to say the words as written. An id without a WAV is left as it is.

Setup (Python 3.12, CPU is enough, ffmpeg on PATH):
  pip install torch==2.8.0 --index-url https://download.pytorch.org/whl/cpu
  pip install kokoro==0.9.4 "misaki[en]==0.9.4" soundfile scipy pyloudnorm
  python -m spacy download en_core_web_sm

The JSON: {text, duration, words: [[start, end, word]], phones: [[start, end, ipa]],
env: loudness 0..1 at 50 Hz}. Times are seconds in the finished m4a. Silence has no
phone, so the gaps between phones are pauses.
"""
import argparse, json, os, re, subprocess, sys, tempfile, warnings
from pathlib import Path

os.environ.setdefault("OPENBLAS_NUM_THREADS", "2")  # leave the rest of the machine alone
import numpy as np
import soundfile as sf
from scipy.ndimage import maximum_filter1d
from scipy.signal import butter, resample_poly, sosfiltfilt

warnings.filterwarnings("ignore")
sys.stdout.reconfigure(encoding="utf-8")

OUT = Path(__file__).resolve().parents[2] / "public" / "head" / "voice"
REPO, REV = "hexgrad/Kokoro-82M", "f3ff3571791e39611d31c381e3a41a3af07b4987"

LINES = {
    "intro": "Hi, I'm Chaitanya. Well, a 3D model of him, built from his own photos. I build AI agents for clinical trials at Faeth Therapeutics. Evenings go to a desert chase, Indian traffic, a film finder, a portfolio tracker, a history library, and a way to bring your own agent to any app. Scroll down, and I'll walk you through them.",
    "cue": "This is Cue, the largest thing here. I built it at Faeth. It plugs into the tools a team already uses, remembers the people and projects, and does the work on a schedule, or when someone asks.",
    "moviebrowser": "The Movie Browser is the one I use every week. Ratings from several sources, watch links, watchlists, and recommendations that actually know what you like.",
    "kosh": "Kosh watches my long-term portfolio. An agent can read it and build dashboards from it. It can never place a trade.",
    "pramana": "Pramana is Indian history with the evidence attached. Every statement points to the exact words it rests on. Where scholars disagree, you see each reading.",
    "sidedock": "sidedock lets the people using your app bring their own AI agent into it. Their subscription does the thinking, so your app pays for no tokens.",
    "sadak": "Sadak is Indian traffic, simulated in your browser. Nobody keeps to a lane. Everyone is looking for a gap. Pick a road, then sit in any driver's seat.",
    "warhaul": "And this is Warhaul. Five crew take a war rig across five kilometres of desert. Five raiders try to stop it. Then the sides swap.",
    "contact": "If you're building agent stuff, I'd like to talk.",
}

# Names, and words the dictionary lacks, in Kokoro's alphabet: (American, British).
# There A I O Q W Y are the diphthongs of day, eye, go, go (British), how, boy.
SAY = {
    "Chaitanya": ("ʧˌItˈʌnjə", "ʧˌItˈʌnjə"),
    "Faeth": ("fˈAθ", "fˈAθ"),
    "Kosh": ("kˈOʃ", "kˈQʃ"),
    "Pramana": ("pɹəmˈɑnə", "pɹəmˈɑːnə"),
    "Sadak": ("sədˈʌk", "sədˈʌk"),
    "Warhaul": ("wˈɔɹhˌɔl", "wˈɔːhˌɔːl"),
    "sidedock": ("sˈIddˌɑk", "sˈIddˌɒk"),
    "watchlists": ("wˈɑʧlˌɪsts", "wˈɒʧlˌɪsts"),
    "kilometres": ("kˈɪləmˌiTəɹz", "kˈɪləmˌiːtəz"),
    "Cue": ("kjˈu", "kjˈuː"),
}
IPA = {"A": "eɪ", "I": "aɪ", "O": "oʊ", "Q": "əʊ", "W": "aʊ", "Y": "ɔɪ", "T": "ɾ", "ʤ": "dʒ", "ʧ": "tʃ", "ᵊ": "ə", "ᵻ": "ɪ"}
BACK = {v: k for k, v in IPA.items() if v not in "əɪ"}

FRAME = 0.025  # one duration step of the model: 600 samples at 24 kHz
LATE = 0.050  # the model's durations sit this far behind its own audio (measured, see refine)
LEAD, TAIL = 0.120, 0.300
SR = 48000
PACE = (153, 170)  # words a minute; a line outside this is spoken again at the nearer end


# ---------------------------------------------------------------- text to phonemes


def phonemes(text, british):
    """The phoneme string, and for each character of it the index of the word it is in."""
    from misaki import en

    g2p = en.G2P(trf=False, british=british, fallback=None)
    marked = text
    for name, say in SAY.items():
        marked = re.sub(rf"\b{re.escape(name)}\b", f"[{name}](/{say[british]}/)", marked)
    ps, tokens = g2p(marked)
    if "❓" in ps:
        raise SystemExit(f"No pronunciation for a word in: {ps}\nAdd it to SAY.")
    owner, w, made, spelled = [], 0, "", [""]
    for t in tokens:
        made += t.phonemes + t.whitespace
        owner += [w] * len(t.phonemes + t.whitespace)
        spelled[-1] += t.text
        if t.whitespace:
            w += 1
            spelled.append("")
    assert made == ps and [s for s in spelled if s] == text.split(), (made, ps, spelled)
    return ps, owner


class Kokoro:
    def __init__(self, models):
        import torch
        from kokoro.model import KModel

        torch.set_num_threads(6)
        self.torch, self.models = torch, models
        self.net = KModel(repo_id=REPO, config=str(self.file("config.json")), model=str(self.file("kokoro-v1_0.pth"))).eval()

    def file(self, name):
        if self.models and (self.models / name).exists():
            return self.models / name
        from huggingface_hub import hf_hub_download

        return hf_hub_download(REPO, name, revision=REV)

    def say(self, text, voice, speed):
        """24 kHz audio, and the segments [symbol, start, end, word] that made it."""
        ps, owner = phonemes(text, british=voice[0] == "b")
        pack = self.torch.load(self.file(f"voices/{voice}.pt"), weights_only=True)
        self.torch.manual_seed(0)  # its breath noise is random; this makes a render repeatable
        out = self.net(ps, pack[len(ps) - 1], speed=speed, return_output=True)
        end = np.cumsum(out.pred_dur.numpy()) * FRAME - LATE
        segs, stress = [], None
        for ch, w, a, b in zip(ps, owner, end[:-2], end[1:-1]):
            if ch in "ˈˌ":  # a stress mark has its own time, which belongs to the sound after it
                stress = a
            elif ch == "ː":  # and a length mark's to the sound before it
                segs[-1][2] = b
            else:
                segs.append([ch, a if stress is None else stress, b, w])
                stress = None
        return out.audio.numpy().astype(np.float64), segs


# ---------------------------------------------------------------- fitting times to the sound

# How each kind of sound looks in three bands (100-900, 900-3500, 4500-11000 Hz), 0 quiet to 1 loud.
KIND = {
    "vowel": (1.0, 1.0, 0.3), "glide": (0.9, 0.6, 0.2), "nasal": (0.9, 0.35, 0.1), "sib": (0.1, 0.4, 1.0), "zib": (0.5, 0.4, 0.9),
    "fric": (0.1, 0.3, 0.5), "vric": (0.7, 0.4, 0.3), "stop": (0.0, 0.0, 0.1), "vtop": (0.35, 0.05, 0.05), "h": (0.3, 0.5, 0.3),
}
OF = {**dict.fromkeys("ɹlwj", "glide"), **dict.fromkeys("mnŋ", "nasal"), **dict.fromkeys("sʃʧ", "sib"), **dict.fromkeys("zʒ", "zib"),
      **dict.fromkeys("fθ", "fric"), **dict.fromkeys("vð", "vric"), **dict.fromkeys("ptk", "stop"), **dict.fromkeys("bdɡʤT", "vtop"), "h": "h"}
STEP = 0.005


def look(ch, side):
    if ch in "ʧʤ":  # an affricate starts as a stop and ends as a hiss
        return np.array(KIND["stop" if side == "start" else "sib"])
    return np.array(KIND[OF.get(ch, "vowel")])


def bands(x, sr):
    """Energy in the three bands every 5 ms, each scaled 0..1 over its own 45 dB range, and overall level in dB."""
    def level(lo, hi, win):
        y = sosfiltfilt(butter(4, [lo, min(hi, sr * 0.49)], "band", fs=sr, output="sos"), x) ** 2
        w = np.hanning(int(win * sr)); e = np.convolve(y, w / w.sum(), "same")
        return 10 * np.log10(e[:: int(STEP * sr)] + 1e-10)
    rows = []
    for lo, hi in ((100, 900), (900, 3500), (4500, 11000)):
        e = level(lo, hi, 0.016)
        rows.append(np.clip((e - np.percentile(e, 97)) / 45 + 1, 0, 1))
    e = level(80, 11000, 0.012)
    return np.array(rows), e - np.percentile(e, 97)


def refine(x, sr, segs, sigma, reach):
    """Turn rough segments into ordered phones [start, end, ipa, word] whose edges sit on the audio.

    The line is cut into phrases at real silence. Phrase ends come from the level. Inside a
    phrase every edge may move by `reach` seconds towards the place where the sound changes
    from what the left phone looks like to what the right one looks like, and pays for the
    distance (`sigma`). Dynamic programming keeps the edges in order.
    """
    B, lev = bands(x, sr)
    n = B.shape[1]
    room = np.percentile(lev, 3)  # a recording has a noise floor; the synthetic voice is far below these
    cut_at, start_at, stop_at = max(-36, room + 10), max(-52, room + 6), max(-48, room + 6)
    on = lev > cut_at
    at = lambda t: int(np.clip(round(t / STEP), 0, n - 1))

    # 1. phones, and the silence between them where there is any
    phones, gap_before, last = [], [], None
    for ch, a, b, w in segs:
        if ch in " .,!?;:—-":
            last = (last[0] if last else a, b)
            continue
        phones.append([ch, a, b, w]); gap_before.append(last); last = None
    phrases, cur = [], [0]
    for i in range(1, len(phones)):
        g = gap_before[i]
        if g:
            lo, hi = at(g[0] - 0.10), at(g[1] + 0.10)
            quiet = [r for r in runs(~on[lo:hi]) if (r[1] - r[0]) * STEP >= (0.13 if phones[i][0] in "ptkbdɡʧʤ" else 0.09)]
            if phrases:  # one silence cannot part two pairs of words
                quiet = [r for r in quiet if lo + r[0] >= phrases[-1][2]]
            if quiet:
                r = max(quiet, key=lambda r: r[1] - r[0])
                a, b = lo + r[0], lo + r[1]
                while a > 0 and not on[a - 1]:  # the model counts part of a pause as the last sound before it
                    a -= 1
                while b < n - 1 and not on[b]:
                    b += 1
                phrases.append((cur, a, b)); cur = []
            elif g[1] > g[0]:  # no silence: the space mostly belongs to the next word
                cut = g[0] + 0.25 * (g[1] - g[0])
                phones[i - 1][2] = phones[i][1] = cut
        cur.append(i)
    live = np.where(on)[0]
    phrases.append((cur, live[-1] + 1, None))

    # 2. each phrase
    out, begin = [], live[0]
    for idx, stop, nxt in phrases:
        P = [phones[i] for i in idx]
        i, j = begin, stop  # a soft f or a fading l is quieter than the cut above: follow it out
        while i > 0 and begin - i < 16 and lev[i - 1] > start_at:
            i -= 1
        while j < n and j - stop < 12 and lev[j] > stop_at:
            j += 1
        loud, s, e = begin * STEP, i * STEP, j * STEP
        begin = nxt
        first, final = P[0][0], P[-1][0]
        floor = out[-1][1] + 0.02 if out else 0.0
        lead = max(floor, s)
        if first in "ptkbdɡʧʤ":  # the mouth closes before a first stop can be heard
            lead = max(floor, loud - 0.06)
        K = len(P)
        prior = [P[k][1] for k in range(1, K)]
        cut = [lead]
        if K > 1:
            grid = np.arange(at(lead), at(e) + 1)
            best = None
            back = []
            need = [max(1, round((0.03 if OF.get(p[0], "vowel") == "vowel" else 0.02) / STEP)) for p in P]
            half = 4  # compare 20 ms either side
            C = np.concatenate([np.zeros((3, 1)), np.cumsum(B, axis=1)], axis=1)
            lo, hi = np.clip(grid - half, 0, n), np.clip(grid + half, 0, n)
            change = (C[:, hi] - C[:, grid]) / np.maximum(hi - grid, 1) - (C[:, grid] - C[:, lo]) / np.maximum(grid - lo, 1)
            for k in range(1, K):
                want = look(P[k][0], "start") - look(P[k - 1][0], "end")
                t = grid * STEP
                far = np.abs(t - np.clip(prior[k - 1], t[0], t[-1]))
                score = 5 * (want @ change) - 0.5 * (far / sigma) ** 2
                score[far > reach + 0.02 * K * (far.min() > reach)] -= 50
                score[: sum(need[:k])] = -1e9
                score[len(grid) - sum(need[k:]) :] = -1e9
                if best is None:
                    total, arg = score, np.zeros(len(grid), int)
                else:
                    d = need[k - 1]
                    run = np.maximum.accumulate(best)
                    where = np.maximum.accumulate(np.where(best == run, np.arange(len(best)), 0))
                    prev = np.full(len(grid), -1e9); prev[d:] = run[:-d]
                    arg = np.zeros(len(grid), int); arg[d:] = where[:-d]
                    total = score + prev
                back.append(arg); best = total
            j = int(np.argmax(best)); path = [j]
            for arg in back[:0:-1]:
                j = int(arg[j]); path.append(j)
            cut += [grid[j] * STEP for j in path[::-1]]
        cut.append(max(e, cut[-1] + (0.05 if final in "ptkbdɡ" else 0.02)))
        out += [[cut[k], cut[k + 1], IPA.get(P[k][0], P[k][0]), P[k][3]] for k in range(K)]
    return out


def runs(mask):
    d = np.diff(np.concatenate([[0], mask.astype(int), [0]]))
    return list(zip(np.where(d == 1)[0], np.where(d == -1)[0]))


# ---------------------------------------------------------------- a person's recording


def timbre(x, sr):
    """Shape of the spectrum every 10 ms: 30 log bands, each with its own level and range taken out."""
    x = resample_poly(x, 16000, sr) if sr != 16000 else x
    n = len(x) // 160
    frames = np.pad(x, 256)[np.arange(n)[:, None] * 160 + np.arange(512)] * np.hanning(512)
    power = np.abs(np.fft.rfft(frames)) ** 2
    mel = lambda f: 2595 * np.log10(1 + f / 700)
    edge = np.linspace(mel(80), mel(7600), 32); f = mel(np.fft.rfftfreq(512, 1 / 16000))
    bank = np.array([np.clip(np.minimum((f - a) / (b - a), (c - f) / (c - b)), 0, None) for a, b, c in zip(edge, edge[1:], edge[2:])])
    m = np.log(power @ bank.T + 1e-4 * np.percentile(power @ bank.T, 95, axis=0))
    m = (m - m.mean(0)) / m.std(0)
    return np.hstack([m, 2 * np.gradient(m, axis=0)])  # how it is changing marks the edges


def warp(a, b):
    """For each frame of a, the matching frame of b (dynamic time warping, one diagonal at a time)."""
    D = np.sqrt(np.maximum((a**2).sum(1)[:, None] + (b**2).sum(1) - 2 * a @ b.T, 0))
    n, m = D.shape
    cost, came = np.full((n + 1, m + 1), np.inf), np.zeros((n + 1, m + 1), np.int8)
    cost[0, 0] = 0
    for d in range(2, n + m + 1):
        i = np.arange(max(1, d - m), min(n, d - 1) + 1); j = d - i
        c = D[i - 1, j - 1]
        three = np.stack([cost[i - 1, j - 1] + 1.6 * c, cost[i - 1, j] + c, cost[i, j - 1] + c])
        came[i, j] = k = three.argmin(0); cost[i, j] = three[k, np.arange(len(i))]
    i, j, total, count = n, m, np.zeros(n), np.zeros(n)
    while i and j:
        total[i - 1] += j - 1; count[i - 1] += 1
        k = came[i, j]; i, j = i - (k != 2), j - (k != 1)
    return total / count


def align(x, sr, reference, phones):
    """Rough segments for a recording: the synthetic reading of the same line is stretched
    onto it, and carries its phonemes along."""
    lev = bands(x, sr)[1]
    live = np.where(lev > max(-36, np.percentile(lev, 3) + 10))[0]  # the room before and after says nothing
    lo, hi = live[0], live[-1] + 1
    a, b = max(0, int((lo * STEP - 0.05) * sr)), int((hi * STEP + 0.05) * sr)
    path = warp(timbre(reference, 24000), timbre(x[a:b], sr))
    to = lambda t: a / sr + 0.01 * float(np.interp(t / 0.01, np.arange(len(path)), path))
    out, last = [], None
    for s, e, ipa, w in phones:
        if last and (last[1] != w or s - last[0] > 0.002):  # a pause is possible between any two words
            out.append([" ", to(last[0]), to(s), w])
        out.append([BACK.get(ipa, ipa), to(s), to(e), w]); last = (e, w)
    return out


# ---------------------------------------------------------------- finishing


def finish(x, sr, phones):
    """48 kHz mono at -18 LUFS with the silence the page expects; shifts the phones to match."""
    import pyloudnorm

    begin = phones[0][0] if phones[0][2] not in ("p", "t", "k", "b", "d", "ɡ", "tʃ", "dʒ") else phones[0][0] + 0.06
    a, b = max(0, int((begin - 0.02) * sr)), min(len(x), int((phones[-1][1] + 0.03) * sr))
    y = x[a:b].copy()
    f = int(0.008 * sr); ramp = np.sin(np.linspace(0, np.pi / 2, f)) ** 2
    y[:f] *= ramp; y[-f:] *= ramp[::-1]
    y = y if sr == SR else resample_poly(y, SR, sr)
    head = LEAD - (begin - a / sr)
    y = np.concatenate([np.zeros(round(head * SR)), y, np.zeros(round((TAIL - 0.03) * SR))])
    y *= 10 ** ((-18 - pyloudnorm.Meter(SR).integrated_loudness(y)) / 20)
    top = 10 ** (-3 / 20)  # leaves room for what AAC adds to a peak
    peak = np.abs(resample_poly(y, 4, 1)).reshape(-1, 4).max(1)
    if peak.max() > top:  # a soft limiter that looks both ways, so it moves nothing in time
        n = int(0.004 * SR) | 1; w = np.hanning(n); need = maximum_filter1d(np.maximum(peak / top, 1), n)
        y *= np.convolve(1 / need, w / w.sum(), "same")
    shift = head - a / sr
    return y, [[p[0] + shift, p[1] + shift, *p[2:]] for p in phones]


def encode(y, path):
    with tempfile.TemporaryDirectory() as d:
        sf.write(f"{d}/a.wav", y, SR, subtype="PCM_24")
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", f"{d}/a.wav", "-c:a", "aac", "-b:a", "80k", "-ac", "1", "-map_metadata", "-1", "-movflags", "+faststart", str(path)], check=True)
    return decode(path, SR)


def decode(path, sr):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-f", "f32le", "-ac", "1", "-ar", str(sr), "-"], check=True, capture_output=True).stdout
    return np.frombuffer(raw, np.float32).astype(np.float64)


def lag(a, b):
    """Seconds by which b runs behind a."""
    n = min(len(a), len(b), 6 * SR); N = 2 ** int(np.ceil(np.log2(2 * n)))
    c = np.fft.irfft(np.fft.rfft(b[:n], N) * np.conj(np.fft.rfft(a[:n], N))); i = int(np.argmax(c))
    return (i if i < N / 2 else i - N) / SR


def loudness(y):
    """RMS over 40 ms every 20 ms, to the power 0.6 (roughly how loud it sounds), top = 1."""
    w = np.hanning(int(0.04 * SR)); r = np.sqrt(np.convolve(y**2, w / w.sum(), "same"))[:: SR // 50]
    r = (r / np.percentile(r, 99.5)) ** 0.6
    return [round(float(min(v, 1)), 3) if v > 0.02 else 0 for v in r]


def narrate(tts, text, voice, speed):
    for _ in range(3):
        x, segs = tts.say(text, voice, speed)
        phones = refine(x, 24000, segs, sigma=0.015, reach=0.05)
        rate = 60 * len(text.split()) / (phones[-1][1] - phones[0][0])
        if PACE[0] - 3 <= rate <= PACE[1] + 3:
            break
        speed *= min(max(rate, PACE[0]), PACE[1]) / rate
    return x, 24000, phones


def write(out, name, text, x, sr, phones):
    y, phones = finish(x, sr, phones)
    z = encode(y, out / f"{name}.m4a")
    late = lag(y, z)
    words = text.split(); spans = [[1e9, 0] for _ in words]; rows = []
    for a, b, ipa, w in phones:
        a, b = round(a + late, 3), round(b + late, 3)
        rows.append([a, b, ipa]); spans[w] = [min(spans[w][0], a), max(spans[w][1], b)]
    data = {"text": text, "duration": round(len(z) / SR, 3), "words": [[*s, w] for s, w in zip(spans, words)], "phones": rows, "env": loudness(z)}
    body = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    (out / f"{name}.json").write_text(body, encoding="utf-8")
    speech = rows[-1][1] - rows[0][0]
    print(f"{name:20s} {data['duration']:6.2f} s  {(out / f'{name}.m4a').stat().st_size / 1024:4.0f} KB  {60 * len(words) / speech:4.0f} wpm  codec lag {late * 1000:+.1f} ms", flush=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--voice", default="am_michael", help="Kokoro voice for every line")
    ap.add_argument("--alternatives", default="", help="voices that also read the intro")
    ap.add_argument("--speed", type=float, default=1.0, help="starting pace, before a line is brought into 150-175 words a minute")
    ap.add_argument("--recordings", type=Path, help="folder of <id>.wav files read by a person")
    ap.add_argument("--only", help="comma-separated ids")
    ap.add_argument("--models", type=Path, help="folder with config.json, kokoro-v1_0.pth and voices/ (default: download)")
    ap.add_argument("--out", type=Path, default=OUT)
    o = ap.parse_args()
    o.out.mkdir(parents=True, exist_ok=True)
    tts = Kokoro(o.models)
    ids = o.only.split(",") if o.only else list(LINES)
    alts = [v for v in o.alternatives.split(",") if v]

    if o.recordings:
        done = []
        for i in ids:
            wav = o.recordings / f"{i}.wav"
            if not wav.exists():
                print(f"{i:20s} no recording, left as it is"); continue
            x = decode(wav, SR)
            segs = align(x, SR, *narrate(tts, LINES[i], o.voice, o.speed)[::2])
            write(o.out, i, LINES[i], x, SR, refine(x, SR, segs, sigma=0.02, reach=0.08)); done.append(i)
        index = o.out / "index.json"
        info = json.loads(index.read_text(encoding="utf-8")) if index.exists() else {"ids": []}
        info["recorded"] = sorted(set(info.get("recorded", [])) | set(done)); info["ids"] = [i for i in LINES if i in set(info["ids"]) | set(done)]
    else:
        for i in ids:
            write(o.out, i, LINES[i], *narrate(tts, LINES[i], o.voice, o.speed))
        if "intro" in ids:
            for v in alts:
                write(o.out, f"intro.{v}", LINES["intro"], *narrate(tts, LINES["intro"], v, o.speed))
        info = {"voice": o.voice, "alternatives": alts, "model": "Kokoro-82M v1.0", "source": f"https://huggingface.co/{REPO}", "revision": REV,
                "licence": "Apache-2.0", "synthetic": True, "ids": [i for i in LINES if (o.out / f"{i}.m4a").exists()]}
    (o.out / "index.json").write_text(json.dumps(info, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
