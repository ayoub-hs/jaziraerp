import { Router, Request, Response } from 'express';
import { openApiSpec } from '../docs/openapi.js';

export const swaggerRouter = Router();

swaggerRouter.get('/openapi.json', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'application/json');
  res.json(openApiSpec);
});

swaggerRouter.get('/', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Documentation API — Al Jazira ERP & Librairie</title>
  <style>
    :root {
      --bg: #0f172a;
      --card-bg: #1e293b;
      --border: #334155;
      --text: #f8fafc;
      --text-muted: #94a3b8;
      --accent: #0ea5e9;
      --accent-hover: #0284c7;
      --get: #10b981;
      --post: #3b82f6;
      --put: #f59e0b;
      --delete: #ef4444;
      --patch: #8b5cf6;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
      padding: 24px;
    }
    .header {
      max-width: 1200px;
      margin: 0 auto 32px;
      padding-bottom: 24px;
      border-bottom: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 16px;
    }
    .title h1 { font-size: 24px; font-weight: 700; color: #fff; }
    .title p { color: var(--text-muted); font-size: 14px; margin-top: 4px; }
    .badge {
      display: inline-block;
      padding: 4px 10px;
      border-radius: 9999px;
      font-size: 12px;
      font-weight: 600;
      background: #0284c7;
      color: #fff;
    }
    .spec-link {
      color: var(--accent);
      text-decoration: none;
      font-size: 14px;
      font-weight: 500;
      border: 1px solid var(--accent);
      padding: 6px 14px;
      border-radius: 6px;
      transition: all 0.2s;
    }
    .spec-link:hover {
      background: var(--accent);
      color: #fff;
    }
    .container {
      max-width: 1200px;
      margin: 0 auto;
    }
    .filter-bar {
      margin-bottom: 24px;
      display: flex;
      gap: 12px;
    }
    .search-input {
      flex: 1;
      padding: 10px 16px;
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      color: #fff;
      font-size: 14px;
      outline: none;
    }
    .search-input:focus { border-color: var(--accent); }
    .tag-section {
      margin-bottom: 32px;
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 12px;
      overflow: hidden;
    }
    .tag-header {
      padding: 16px 20px;
      background: rgba(255, 255, 255, 0.02);
      border-bottom: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .tag-title { font-size: 18px; font-weight: 600; color: #38bdf8; }
    .tag-desc { font-size: 13px; color: var(--text-muted); }
    .endpoint-list { list-style: none; }
    .endpoint {
      border-bottom: 1px solid var(--border);
      padding: 14px 20px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .endpoint:last-child { border-bottom: none; }
    .endpoint-row {
      display: flex;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
    }
    .method {
      display: inline-block;
      width: 70px;
      text-align: center;
      font-size: 12px;
      font-weight: 700;
      padding: 4px 8px;
      border-radius: 6px;
      color: #fff;
    }
    .method.get { background: var(--get); }
    .method.post { background: var(--post); }
    .method.put { background: var(--put); }
    .method.delete { background: var(--delete); }
    .method.patch { background: var(--patch); }
    .path { font-family: monospace; font-size: 15px; font-weight: 600; color: #fff; }
    .summary { font-size: 14px; color: var(--text-muted); flex: 1; }
    .params {
      font-size: 12px;
      color: #94a3b8;
      background: rgba(0,0,0,0.2);
      padding: 8px 12px;
      border-radius: 6px;
      margin-top: 4px;
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="title">
      <h1>Al Jazira ERP & Librairie — OpenAPI 3.0</h1>
      <p>Documentation interactive et hors-ligne des APIs REST (Produits, Ventes, Commandes, Librairie & Services)</p>
    </div>
    <div style="display: flex; gap: 10px; align-items: center;">
      <span class="badge">OpenAPI 3.0.3</span>
      <a class="spec-link" href="/api-docs/openapi.json" target="_blank">Télécharger JSON</a>
    </div>
  </div>

  <div class="container">
    <div class="filter-bar">
      <input type="text" id="searchInput" class="search-input" placeholder="Filtrer les routes par mot-clé (ex: /products, /sales, isbn, bundle)..." />
    </div>

    <div id="endpointsContainer"></div>
  </div>

  <script>
    const spec = ${JSON.stringify(openApiSpec)};

    function renderDocs(filter = '') {
      const container = document.getElementById('endpointsContainer');
      container.innerHTML = '';
      const filterLower = filter.toLowerCase().trim();

      const tags = {};
      spec.tags.forEach(t => {
        tags[t.name] = { desc: t.description, endpoints: [] };
      });
      if (!tags['General']) tags['General'] = { desc: 'General Endpoints', endpoints: [] };

      Object.entries(spec.paths).forEach(([path, methods]) => {
        Object.entries(methods).forEach(([method, def]) => {
          const tag = (def.tags && def.tags[0]) || 'General';
          if (!tags[tag]) tags[tag] = { desc: '', endpoints: [] };
          tags[tag].endpoints.push({
            path: '/api' + path,
            method: method.toUpperCase(),
            summary: def.summary || '',
            parameters: def.parameters || [],
            requestBody: def.requestBody
          });
        });
      });

      Object.entries(tags).forEach(([tagName, group]) => {
        const matching = group.endpoints.filter(e => 
          !filterLower || 
          e.path.toLowerCase().includes(filterLower) || 
          e.summary.toLowerCase().includes(filterLower) ||
          e.method.toLowerCase().includes(filterLower)
        );

        if (matching.length === 0) return;

        const sec = document.createElement('div');
        sec.className = 'tag-section';
        sec.innerHTML = \`
          <div class="tag-header">
            <div>
              <div class="tag-title">\${tagName}</div>
              <div class="tag-desc">\${group.desc}</div>
            </div>
            <span class="badge">\${matching.length} route\${matching.length > 1 ? 's' : ''}</span>
          </div>
          <ul class="endpoint-list">
            \${matching.map(e => \`
              <li class="endpoint">
                <div class="endpoint-row">
                  <span class="method \${e.method.toLowerCase()}">\${e.method}</span>
                  <span class="path">\${e.path}</span>
                  <span class="summary">\${e.summary}</span>
                </div>
                \${e.parameters.length > 0 ? \`
                  <div class="params">
                    <strong>Paramètres:</strong> \${e.parameters.map(p => p.name + ' (' + p.in + (p.required ? ', obligatoire' : '') + ')').join(', ')}
                  </div>
                \` : ''}
              </li>
            \`).join('')}
          </ul>
        \`;
        container.appendChild(sec);
      });
    }

    document.getElementById('searchInput').addEventListener('input', (e) => {
      renderDocs(e.target.value);
    });

    renderDocs();
  </script>
</body>
</html>`);
});
