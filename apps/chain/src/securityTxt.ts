export function securityTxtResponse(request: Request): Response {
  const canonical = new URL('/.well-known/security.txt', request.url).toString()
  const body = [
    'Contact: mailto:security@clex.in',
    'Expires: 2027-11-28T00:00:00.000Z',
    'Policy: https://github.com/Abhinavv-007/clex/blob/main/SECURITY.md',
    'Preferred-Languages: en',
    `Canonical: ${canonical}`,
    '',
  ].join('\n')
  const headers = new Headers({
    'content-type': 'text/plain; charset=utf-8',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
    'referrer-policy': 'no-referrer',
    'cache-control': 'no-store',
  })
  return new Response(request.method === 'HEAD' ? null : body, { status: 200, headers })
}
