import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';

const root = resolve('.');
const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon' };

createServer(async (request, response) => {
    try {
        const path = resolve(root, '.' + decodeURIComponent(new URL(request.url, 'http://localhost').pathname));
        if (!path.startsWith(root + sep) && path !== root) throw new Error('Invalid path');
        const file = path === root ? resolve(root, 'index.html') : path;
        const content = await readFile(file);
        response.writeHead(200, { 'Content-Type': (types[extname(file)] ?? 'application/octet-stream') + '; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(content);
    } catch (error) {
        response.writeHead(404);
        response.end('Not found');
    }
}).listen(4173, '127.0.0.1');
