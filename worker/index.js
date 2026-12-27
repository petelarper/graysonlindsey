// Serves the GitHub Pages site on graysonlindsey.com, so a push to main is all
// it takes to update the site.
const ORIGIN = 'https://petelarper.github.io/portfolio';
const HOST = 'graysonlindsey.com';

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.hostname !== HOST || url.protocol !== 'https:') {
      return Response.redirect(`https://${HOST}${url.pathname}${url.search}`, 301);
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405 });
    }
    const response = await fetch(ORIGIN + url.pathname + url.search, {
      method: request.method,
      headers: request.headers,
      redirect: 'manual',
    });
    // GitHub adds the trailing slash to folders (/admin) with its own address.
    const location = response.headers.get('location');
    if (!location) return response;
    const headers = new Headers(response.headers);
    headers.set('location', location.replace(/^https?:\/\/petelarper\.github\.io\/portfolio/, `https://${HOST}`));
    return new Response(response.body, { status: response.status, headers });
  },
};
