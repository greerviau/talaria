import { startServer } from './server.ts'

const server = await startServer({ port: Number(process.env.TALARIA_PORT ?? 7720) })
console.log(`Talaria is listening on http://127.0.0.1:${server.port}`)
