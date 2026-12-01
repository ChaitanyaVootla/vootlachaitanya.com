// The CloudFront function "vootla-rewrite-index", which runs on every viewer
// request to vootlachaitanya.com. This file is a copy for the record: the
// function itself lives in CloudFront and is not deployed by scripts/deploy.sh.
// To change it, edit here, then update and publish the function by hand:
//
//   aws cloudfront describe-function --name vootla-rewrite-index        (gives the ETag)
//   aws cloudfront update-function --name vootla-rewrite-index --if-match <ETag> \
//     --function-config Comment="...",Runtime=cloudfront-js-2.0 --function-code fileb://<code-only copy>
//   aws cloudfront test-function ...   then   aws cloudfront publish-function ...
//
// Upload only the handler below, without this header.

function handler(event) {
    var request = event.request;
    var uri = request.uri;
    var host = request.headers.host ? request.headers.host.value : '';

    // One host only. www answers with a permanent redirect to the bare domain,
    // so files without a canonical tag (the resume PDF) are not indexed twice.
    if (host === 'www.vootlachaitanya.com') {
        var parts = [];
        for (var key in request.querystring) {
            var entry = request.querystring[key];
            var values = entry.multiValue ? entry.multiValue : [entry];
            for (var i = 0; i < values.length; i++) {
                parts.push(values[i].value === '' ? key : key + '=' + values[i].value);
            }
        }
        return {
            statusCode: 301,
            statusDescription: 'Moved Permanently',
            headers: {
                location: { value: 'https://vootlachaitanya.com' + uri + (parts.length ? '?' + parts.join('&') : '') },
                'cache-control': { value: 'public, max-age=3600' }
            }
        };
    }

    if (uri === '/opengraph-image' || uri === '/twitter-image') {
        return request;
    }

    if (uri.endsWith('/')) {
        request.uri = uri + 'index.html';
    } else if (!uri.includes('.')) {
        request.uri = uri + '/index.html';
    }

    return request;
}
