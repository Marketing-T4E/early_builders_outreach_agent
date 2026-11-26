'use strict';
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const express = require('express');
const auth = require('./lib/auth');
const { hasDb } = require('./db/pool');
const { startScheduler } = require('./lib/scheduler');

const PORT = process.env.PORT;
if (!PORT) {
  console.error('PORT no está definido; el runtime debe inyectarlo.');
  process.exit(1);
}

// Login con Microsoft como en latam_growth: se activa solo cuando existen las cuatro variables AZURE_*.
// Diagnóstico solo por nombre de variable, nunca con su valor.
const missingAuth = auth.missingAuthSettings();
if (auth.authMode() === 'microsoft') {
  console.log('Acceso: inicio de sesión con Microsoft (Entra ID, solo cuentas del tenant de think4ever).');
  if (missingAuth.length) console.warn(`Acceso: falta ${missingAuth.join(', ')} (las sesiones terminan en cada reinicio).`);
} else {
  console.warn(`AVISO: el servicio está SIN LOGIN (fase de QA): cualquiera con el enlace entra. Para activar el login con Microsoft faltan: ${missingAuth.join(', ')}.`);
}

// Diagnóstico seguro al arrancar: solo nombres de variables, nunca sus valores.
const OPTIONAL = {
  'redacción con Claude': ['ANTHROPIC_API_KEY'],
  'fuente GitHub': ['GITHUB_TOKEN'],
  'fuente Bluesky (búsqueda con sesión)': ['BLUESKY_HANDLE', 'BLUESKY_APP_PASSWORD'],
};
for (const [what, names] of Object.entries(OPTIONAL)) {
  const missing = names.filter((n) => !String(process.env[n] || '').trim());
  if (missing.length) console.warn(`${what}: faltan ${missing.join(', ')}`);
}
// Solo Anthropic (lib/drafter.js): avisa si alguien intenta cambiar el destino o el modelo.
for (const k of ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_PROFILE']) {
  if (String(process.env[k] || '').trim()) console.warn(`${k} está definido y se ignora: las llamadas van siempre a la API de Anthropic.`);
}
try { require('./lib/drafter').model(); } catch (e) { console.error(`${e.message}. Las corridas no redactarán hasta corregirlo.`); }

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
// Encabezados de seguridad: sin incrustar en otros sitios, sin adivinar tipos de contenido
// (el reporte en Markdown trae texto de terceros), sin filtrar la URL al abrir enlaces externos.
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'");
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});
app.use(express.json({ limit: '64kb' }));

app.get(['/health', '/api/health'], (req, res) => res.json({ status: 'ok' }));

auth.mount(app); // de aquí en adelante todo pide sesión (o, sin login, va a nombre del usuario de QA)
app.use(require('./routes/api'));
app.use(express.static(path.join(__dirname, 'public'), {
  redirect: false,
  setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate'),
}));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Error interno' });
});

(async () => {
  if (hasDb()) {
    await require('./db/migrate').migrate();
    console.log('tablas listas');
  } else {
    console.warn('Sin base de datos: la cola y la corrida diaria no funcionan (solo pruebas locales).');
  }
  app.listen(PORT, () => {
    console.log(`Agente de escucha en el puerto ${PORT} (${auth.authMode() === 'microsoft' ? 'login con Microsoft' : 'SIN LOGIN'})`);
    if (hasDb()) startScheduler();
  });
})().catch((e) => {
  console.error('Fallo al arrancar:', e.message);
  process.exit(1);
});
