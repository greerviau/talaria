import { startServer } from './server.ts'

const server = await startServer({
  port: Number(process.env.TALARIA_PORT ?? 7720),
  dbPath: process.env.TALARIA_DB,
  secret: process.env.TALARIA_SECRET,
  passwordHash: process.env.TALARIA_PASSWORD_HASH,
  webRoot: process.env.TALARIA_WEB_ROOT,
})
console.log(`Talaria is listening on http://127.0.0.1:${server.port}`)
