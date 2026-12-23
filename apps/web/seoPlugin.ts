import type { Plugin } from 'vite';

/** Public address of the site. Set SITE_URL on the host when the domain changes; every link below follows */
const SITE_URL = (process.env.SITE_URL || 'https://dalat-cloud-hunting.onrender.com').replace(/\/+$/, '');
const PAGES = ['/', '/san-may-da-lat.html'];

/** Fills %SITE_URL% in the HTML pages and writes robots.txt and sitemap.xml */
export function seo(): Plugin {
  return {
    name: 'seo',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => html.replaceAll('%SITE_URL%', SITE_URL),
    },
    generateBundle() {
      const urls = PAGES.map((page) => `  <url><loc>${SITE_URL}${page}</loc></url>`).join('\n');
      this.emitFile({
        type: 'asset',
        fileName: 'sitemap.xml',
        source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
      });
      this.emitFile({
        type: 'asset',
        fileName: 'robots.txt',
        source: `User-agent: *\nDisallow: /api/\n\nSitemap: ${SITE_URL}/sitemap.xml\n`,
      });
    },
  };
}
