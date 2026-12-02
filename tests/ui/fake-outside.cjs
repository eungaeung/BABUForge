/*
 * Loaded into the app's main process before the app itself (electron -r). It stands in for
 * everything outside the app: NovelAI, any other address, and the Windows recycle bin. What the app
 * asked for is written to BABU_UI_LOG, one JSON object per line.
 */
const { appendFileSync, mkdirSync, renameSync } = require('node:fs')
const { basename, join } = require('node:path')
const { app, session, shell } = require('electron')
const { encode } = require('@msgpack/msgpack')
const sharp = require('sharp')

const log = (entry) => appendFileSync(process.env.BABU_UI_LOG, `${JSON.stringify(entry)}\n`)

/** A picture of the requested size. Its colour depends on the seed, so pictures can be told apart. */
function picture({ width, height, seed }) {
  const background = { r: seed % 256, g: (seed * 7) % 256, b: 160 }
  return sharp({ create: { width, height, channels: 3, background } }).png().toBuffer()
}

function frame(message) {
  const body = Buffer.from(encode(message))
  const length = Buffer.alloc(4)
  length.writeUInt32BE(body.length)
  return Buffer.concat([length, body])
}

globalThis.fetch = async (url, init = {}) => {
  const address = String(url instanceof Request ? url.url : url)
  if (address === 'https://image.novelai.net/user/subscription') {
    return Response.json({
      tier: 3,
      expiresAt: Math.floor(Date.now() / 1000) + 86400,
      trainingStepsLeft: { fixedTrainingStepsLeft: 1234, purchasedTrainingSteps: 0 },
      usage: { percent: 80, purchasedPercent: 0, isNegative: false, timeUntilNextPercent: 600 }
    })
  }
  if (address === 'https://image.novelai.net/ai/generate-image-stream') {
    const payload = JSON.parse(init.body)
    const { seed, width, height } = payload.parameters
    log({ kind: 'generate', seed, width, height, input: payload.input })
    const image = await picture(payload.parameters)
    return new Response(Buffer.concat([frame({ event_type: 'intermediate', step_ix: 1, image }), frame({ event_type: 'final', image })]))
  }
  log({ kind: 'blocked', address })
  throw new Error(`The UI tests do not allow ${address}`)
}

// Pictures "in the recycle bin" wait in a folder of the test instead.
shell.trashItem = async (path) => {
  log({ kind: 'trash', path })
  const bin = join(process.env.BABU_DATA_DIR, 'fake-recycle-bin')
  mkdirSync(bin, { recursive: true })
  renameSync(path, join(bin, basename(path)))
}

// The window may only load its own files and talk to the app's own server.
app.whenReady().then(() => {
  session.defaultSession.webRequest.onBeforeRequest((details, done) => {
    const outside = /^(https?|wss?):/.test(details.url) && new URL(details.url).hostname !== '127.0.0.1'
    if (outside) log({ kind: 'blocked', address: details.url })
    done({ cancel: outside })
  })
})
