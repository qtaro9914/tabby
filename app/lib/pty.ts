import * as nodePTY from 'node-pty'
import { v4 as uuidv4 } from 'uuid'
import { ipcMain } from 'electron'
import { Application } from './app'
import { UTF8Splitter } from './utfSplitter'
import { isBundledConPTY, translateBundledConPTYInput } from './conptyInput'
import { Observable, Subject, Subscription, debounceTime } from 'rxjs'

// Electron IPC serializes a Buffer's whole backing ArrayBuffer, not just its
// view. Small Buffers are views into Node's shared allocation pool (64 KiB
// since Node 24), so a ~4 KB PTY chunk would ship 64 KiB per message. Copy it
// into an exactly-sized, unpooled Buffer before it crosses IPC
function toUnpooledBuffer (data: Buffer): Buffer {
    if (data.byteOffset === 0 && data.byteLength === data.buffer.byteLength) {
        return data
    }
    const copy = Buffer.allocUnsafeSlow(data.length)
    data.copy(copy)
    return copy
}

class PTYDataQueue {
    private buffers: Buffer[] = []
    private delta = 0
    private maxChunk = parseInt(process.env.TABBY_FLOW_MAX_CHUNK ?? '') || 1024 * 100
    private maxDelta = parseInt(process.env.TABBY_FLOW_MAX_DELTA ?? '') || this.maxChunk * 5
    private flowPaused = false
    private decoder = new UTF8Splitter()
    private output$ = new Subject<Buffer>()
    private outputSubscription: Subscription
    private disposed = false

    constructor (private pty: nodePTY.IPty, private onData: (data: Buffer) => void) {
        this.outputSubscription = this.output$.pipe(debounceTime(500)).subscribe(() => {
            const remainder = this.decoder.flush()
            if (remainder.length) {
                this.onData(remainder)
            }
        })
    }

    push (data: Buffer) {
        if (this.disposed) {
            return
        }
        this.buffers.push(data)
        this.maybeEmit()
    }

    ack (length: number) {
        if (this.disposed) {
            return
        }
        this.delta -= length
        this.maybeEmit()
    }

    dispose (): void {
        if (this.disposed) {
            return
        }
        this.disposed = true
        if (this.buffers.length) {
            const remainder = this.decoder.write(Buffer.concat(this.buffers))
            if (remainder.length) {
                this.onData(remainder)
            }
        }
        const decoderRemainder = this.decoder.flush()
        if (decoderRemainder.length) {
            this.onData(decoderRemainder)
        }
        this.buffers = []
        this.outputSubscription.unsubscribe()
        this.output$.complete()
    }

    private maybeEmit () {
        if (this.disposed) {
            return
        }
        if (this.delta <= this.maxDelta && this.flowPaused) {
            this.resume()
            return
        }
        if (this.buffers.length > 0) {
            if (this.delta > this.maxDelta && !this.flowPaused) {
                this.pause()
                return
            }

            const buffersToSend: Buffer[] = []
            let totalLength = 0
            while (totalLength < this.maxChunk && this.buffers.length) {
                totalLength += this.buffers[0].length
                buffersToSend.push(this.buffers.shift()!)
            }

            if (buffersToSend.length === 0) {
                return
            }

            let toSend = Buffer.concat(buffersToSend)
            if (toSend.length > this.maxChunk) {
                this.buffers.unshift(toSend.slice(this.maxChunk))
                toSend = toSend.slice(0, this.maxChunk)
            }
            this.emitData(toSend)
            this.delta += toSend.length

            if (this.buffers.length) {
                setImmediate(() => this.maybeEmit())
            }
        }
    }

    private emitData (data: Buffer) {
        const validChunk = this.decoder.write(data)
        this.onData(validChunk)
        this.output$.next(validChunk)
    }

    private pause () {
        this.pty.pause()
        this.flowPaused = true
    }

    private resume () {
        this.pty.resume()
        this.flowPaused = false
        this.maybeEmit()
    }
}

export class PTY {
    private pty: nodePTY.IPty
    private outputQueue: PTYDataQueue
    private closedSubject = new Subject<void>()
    // Decided from this PTY's own spawn options, so a renderer that falls back to the built-in
    // ConPTY or reattaches to this PTY later can't get it wrong.
    private bundledConPTY: boolean
    exited = false

    constructor (private id: string, private app: Application, ...args: any[]) {
        this.pty = (nodePTY as any).spawn(...args)
        this.bundledConPTY = isBundledConPTY(process.platform, args[2])
        const legacyPTY = this.pty as any
        legacyPTY.on('close', (...eventArgs) => {
            setImmediate(() => this.emit('close', ...eventArgs))
        })

        this.outputQueue = new PTYDataQueue(this.pty, data => {
            const payload = toUnpooledBuffer(data)
            setImmediate(() => this.emit('data', payload))
        })

        this.pty.onData(data => this.outputQueue.push(Buffer.from(data)))
        this.pty.onExit(event => {
            this.exited = true
            this.outputQueue.dispose()
            // Flush queued data before notifying the renderer of process exit.
            setImmediate(() => this.emit('exit', event.exitCode, event.signal))
            this.closedSubject.next()
            this.closedSubject.complete()
        })
    }

    getPID (): number {
        return this.pty.pid
    }

    get closed$ (): Observable<void> {
        return this.closedSubject.asObservable()
    }

    resize (columns: number, rows: number): void {
        if ((this.pty as any)._writable) {
            this.pty.resize(columns, rows)
        }
    }

    write (buffer: Buffer): void {
        if ((this.pty as any)._writable) {
            this.pty.write((this.bundledConPTY ? translateBundledConPTYInput(buffer) : buffer) as any)
        }
    }

    ackData (length: number): void {
        this.outputQueue.ack(length)
    }

    kill (signal?: string): void {
        this.pty.kill(signal)
    }

    private emit (event: string, ...args: any[]) {
        this.app.broadcast(`pty:${this.id}:${event}`, ...args)
        if (event === 'close') {
            this.closedSubject.next()
            this.closedSubject.complete()
        }
    }
}

export class PTYManager {
    private ptys = new Map<string, PTY>()

    init (app: Application): void {
        ipcMain.on('pty:spawn', (event, ...options) => {
            const id = uuidv4().toString()

            try {
                const pty = new PTY(id, app, ...options)
                this.ptys.set(id, pty)

                // A PTY owns its output queue and native event handlers. Release
                // the manager's reference as soon as the child process exits so
                // repeatedly opened terminals cannot accumulate in this table.
                pty.closed$.subscribe(() => {
                    if (this.ptys.get(id) === pty) {
                        this.ptys.delete(id)
                    }
                })
            } catch (error) {
                // Spawning fails for reasons the user can act on - an invalid
                // working directory being by far the most common one. Reporting
                // that back beats taking down the main process with an
                // uncaught exception.
                const cwd = options[2]?.cwd
                event.returnValue = {
                    error: cwd ? `${error.message} (working directory: ${cwd})` : error.message,
                }
                return
            }
            event.returnValue = { id }
        })

        ipcMain.on('pty:exists', (event, id) => {
            const pty = this.ptys.get(id)
            event.returnValue = Boolean(pty && !pty.exited)
        })

        ipcMain.on('pty:get-pid', (event, id) => {
            event.returnValue = this.ptys.get(id)?.getPID()
        })

        ipcMain.on('pty:resize', (_event, id, columns, rows) => {
            this.ptys.get(id)?.resize(columns, rows)
        })

        ipcMain.on('pty:write', (_event, id, data) => {
            this.ptys.get(id)?.write(Buffer.from(data))
        })

        ipcMain.on('pty:kill', (_event, id, signal) => {
            this.ptys.get(id)?.kill(signal)
        })

        ipcMain.on('pty:ack-data', (_event, id, length) => {
            this.ptys.get(id)?.ackData(length)
        })
    }
}
