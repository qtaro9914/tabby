import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'

// SplitTabComponent needs the whole Angular app, so probe the real methods in isolation
function loadMembers (file, className, names, bindings = {}) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8')
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
    const cls = ast.statements.find(n => ts.isClassDeclaration(n) && n.name?.text === className)
    const members = names.map(name => cls.members.find(n => n.name?.getText(ast) === name).getText(ast))
    const code = ts.transpileModule(`class Probe { ${members.join('\n')} }; return Probe`, {
        compilerOptions: { target: ts.ScriptTarget.ES2020 },
    }).outputText
    return new Function(...Object.keys(bindings), code)(...Object.values(bindings))
}
class Container {
    constructor (children = [], orientation = 'h') { this.children = children; this.orientation = orientation }
    normalize () { }
}
const Probe = loadMembers('../src/components/splitTab.component.ts', 'SplitTabComponent', ['layout', 'isDropZoneValid', 'onTabDropped', 'getParentOf'], { SplitContainer: Container })

function split (panes) {
    const probe = Object.assign(new Probe(), {
        root: new Container(panes),
        _dropZones: [],
        _spanners: [],
        _tabDragActive: false,
        dropZonesOutdated: false,
        paneGeometries: new Map(),
        added: [],
        adopted: [],
        tabAdopted: { next: tab => probe.adopted.push(tab) },
        add (tab, relative, side) { this.added.push([tab, relative, side]) },
        // One zone per pane, enough to tell layouts apart
        layoutInternal (root) {
            for (const child of root.children) {
                this._dropZones.push({ type: 'relative', relativeTo: child, side: 'b', x: 0, y: 0, w: 0, h: 0 })
            }
        },
    })
    return probe
}

const [a, b, c, dragged] = ['a', 'b', 'c', 'dragged'].map(id => ({ id }))

test('a layout during a drag keeps the zones the drag started with, and the next layout rebuilds them', () => {
    const s = split([a, b, c])
    s.layout()
    const started = s._dropZones
    assert.equal(started.length, 3)

    s._tabDragActive = true
    s.root.children = [a, b]
    s.layout()
    assert.equal(s._dropZones, started)
    assert.equal(s.dropZonesOutdated, true)

    s._tabDragActive = false
    s.layout()
    assert.deepEqual(s._dropZones.map(z => z.relativeTo), [a, b])
    assert.equal(s.dropZonesOutdated, false)
})

test('a drop on a kept zone whose pane closed during the drag is ignored', () => {
    const s = split([a, b, c])
    s.layout()
    const [, zoneB, zoneC] = s._dropZones
    s._tabDragActive = true
    s.root.children = [a, b]
    s.layout()

    s.onTabDropped(dragged, zoneC)
    assert.deepEqual(s.added, [])
    assert.deepEqual(s.adopted, [])

    s.onTabDropped(dragged, zoneB)
    assert.deepEqual(s.added, [[dragged, b, 'b']])
    assert.deepEqual(s.adopted, [dragged])
})

test('absolute zones stay valid only while their container and position still exist', () => {
    const inner = new Container([b, c], 'v')
    const s = split([a, inner])
    assert.equal(s.isDropZoneValid({ type: 'absolute', container: inner, position: 1 }), true)
    assert.equal(s.isDropZoneValid({ type: 'absolute', container: s.root, position: 1 }), true)
    inner.children = [b]
    assert.equal(s.isDropZoneValid({ type: 'absolute', container: inner, position: 1 }), false)
    s.root.children = [a]
    assert.equal(s.isDropZoneValid({ type: 'absolute', container: inner, position: 0 }), false)
    assert.equal(s.isDropZoneValid({ type: 'relative', side: 'l' }), true)
})
