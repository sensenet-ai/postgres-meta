import './sentry.js'
import * as Sentry from '@sentry/node'
import cors from '@fastify/cors'
import swagger from '@fastify/swagger'
import { fastify, FastifyInstance, FastifyServerOptions } from 'fastify'
import { PG_META_REQ_HEADER, MAX_BODY_LIMIT } from './constants.js'
import routes from './routes/index.js'
import { extractRequestForLogging } from './utils.js'
// Pseudo package declared only for this module
import pkg from '#package.json' with { type: 'json' }

export const build = (opts: FastifyServerOptions = {}): FastifyInstance => {
  const app = fastify({
    disableRequestLogging: true,
    requestIdHeader: PG_META_REQ_HEADER,
    bodyLimit: MAX_BODY_LIMIT,
    ...opts,
  })
  Sentry.setupFastifyErrorHandler(app)

  app.setErrorHandler((error, request, reply) => {
    app.log.error({ error: error.toString(), request: extractRequestForLogging(request) })
    reply.code(500).send({ error: error.message })
  })

  app.setNotFoundHandler((request, reply) => {
    app.log.error({ error: 'Not found', request: extractRequestForLogging(request) })
    reply.code(404).send({ error: 'Not found' })
  })

  app.register(swagger, {
    openapi: {
      servers: [],
      info: {
        title: 'postgres-meta',
        description: 'A REST API to manage your Postgres database',
        version: pkg.version,
      },
    },
  })

  app.register(cors)

  app.get('/', async (_request, _reply) => {
    return {
      status: 200,
      name: pkg.name,
      version: pkg.version,
      documentation: 'https://github.com/supabase/postgres-meta',
    }
  })

  app.get('/health', async (_request, _reply) => {
    return { date: new Date() }
  })

  // List all databases in the cluster (for multi-database project pickers).
  // No X-PG-Meta-Db header needed — this always connects to the default db
  // and queries the cluster catalog.
  app.get('/databases', async (_request, _reply) => {
    const { PostgresMeta } = await import('../lib/index.js')
    const { DEFAULT_POOL_CONFIG, PG_CONNECTION } = await import('./constants.js')
    const pgMeta = new PostgresMeta({
      ...DEFAULT_POOL_CONFIG,
      connectionString: PG_CONNECTION,
    })
    const { data, error } = await pgMeta.query(
      `SELECT datname as name, pg_catalog.pg_get_userbyid(datdba) as owner
       FROM pg_database
       WHERE datistemplate = false
       ORDER BY datname`
    )
    await pgMeta.end()
    if (error) {
      return _reply.code(500).send({ error: error.message })
    }
    return data
  })

  app.register(routes)

  return app
}
