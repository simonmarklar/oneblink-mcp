/**
 * Authorization Code + PKCE (S256) login against the Cognito pool using a
 * loopback redirect server. Tokens stay in memory: they are never logged,
 * written to disk, or included in error messages.
 */
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'
import {
  buildAuthorizeUrl,
  codeChallengeS256,
  generateCodeVerifier,
  generateState,
  parseTokenResponse,
  type OAuthEndpoints,
  type TokenSet,
} from './probe-setup-lib.js'

export type RedirectHost = 'localhost' | '127.0.0.1'

export interface LoginOptions {
  clientId: string
  endpoints: OAuthEndpoints
  /** Host name used in the redirect URI. Must match the app client's callback URL. */
  redirectHost?: RedirectHost
  /** Fixed port, or omit for a random free port. */
  port?: number | undefined
  scope?: string
  timeoutMs?: number
  /** Opens the authorize URL. Defaults to the system browser. */
  openBrowser?: (url: string) => void | Promise<void>
  fetch?: typeof fetch
  log?: (message: string) => void
}

const SAFE_CODE = /^[A-Za-z_]{1,40}$/

function page(message: string): string {
  return `<!doctype html><meta charset="utf-8"><title>OneBlink probe</title><p>${message}</p>`
}

/** Opens a URL in the system browser without a shell. */
export function openInBrowser(url: string): void {
  const [command, args]: [string, string[]] =
    process.platform === 'win32'
      ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]]
  const child = spawn(command, args, { stdio: 'ignore', detached: true })
  child.on('error', () => {
    // The URL is also printed, so the user can open it manually.
  })
  child.unref()
}

export async function login(options: LoginOptions): Promise<TokenSet> {
  const host = options.redirectHost ?? 'localhost'
  const scope = options.scope ?? 'openid'
  const timeoutMs = options.timeoutMs ?? 120_000
  const log = options.log ?? (() => undefined)
  const doFetch = options.fetch ?? fetch
  const open = options.openBrowser ?? openInBrowser

  const verifier = generateCodeVerifier()
  const state = generateState()

  let settle!: (outcome: { code: string } | { error: string }) => void
  const outcome = new Promise<{ code: string } | { error: string }>(
    (resolve) => {
      settle = resolve
    },
  )

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname !== '/callback') {
      res.writeHead(404).end()
      return
    }
    const fail = (message: string): void => {
      res
        .writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' })
        .end(page('Login failed. You can close this tab.'))
      settle({ error: message })
    }
    const params = url.searchParams
    const providerError = params.get('error')
    if (providerError) {
      fail(
        `Authorization failed (${SAFE_CODE.test(providerError) ? providerError : 'unknown_error'})`,
      )
      return
    }
    if (params.get('state') !== state) {
      fail('Authorization response state did not match')
      return
    }
    const iss = params.get('iss')
    if (iss && options.endpoints.issuer && iss !== options.endpoints.issuer) {
      fail('Authorization response issuer did not match')
      return
    }
    const code = params.get('code')
    if (!code) {
      fail('Authorization response had no code')
      return
    }
    res
      .writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      .end(page('Login complete. You can close this tab.'))
    settle({ code })
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? 0, '127.0.0.1', resolve)
  })
  const port = (server.address() as AddressInfo).port
  const redirectUri = `http://${host}:${port}/callback`

  const timer = setTimeout(
    () => settle({ error: 'Timed out waiting for the browser login' }),
    timeoutMs,
  )
  try {
    const authorizeUrl = buildAuthorizeUrl({
      authorizationEndpoint: options.endpoints.authorizationEndpoint,
      clientId: options.clientId,
      redirectUri,
      scope,
      state,
      codeChallenge: codeChallengeS256(verifier),
    })
    log(`Redirect URI: ${redirectUri}`)
    log(`Open this URL if the browser does not open:\n${authorizeUrl}`)
    try {
      await open(authorizeUrl)
    } catch {
      log('Could not open the browser automatically.')
    }
    const result = await outcome
    if ('error' in result) throw new Error(result.error)

    const response = await doFetch(options.endpoints.tokenEndpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: options.clientId,
        code: result.code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      }).toString(),
    })
    let json: unknown
    try {
      json = await response.json()
    } catch {
      throw new Error(
        `Token endpoint returned status ${response.status} with an unreadable body`,
      )
    }
    return parseTokenResponse(json)
  } finally {
    clearTimeout(timer)
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

/** Prompts for a value without echoing it. Works on Windows and bash. */
export function promptHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    process.stdout.write(question)
    const muted = new Writable({
      write(_chunk, _encoding, callback) {
        callback()
      },
    })
    const rl = createInterface({
      input: process.stdin,
      output: muted,
      terminal: true,
    })
    rl.question('', (answer) => {
      rl.close()
      process.stdout.write('\n')
      resolve(answer.trim())
    })
  })
}
