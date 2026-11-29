import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BehaviorSubject } from 'rxjs'
import { SplitTabDropZoneComponent } from '../src/components/splitTabDropZone.component.ts'

const dragged = { id: 'dragged' }
const other = { id: 'other' }

// Builds a zone the way Angular does: constructor, then inputs, then ngOnChanges and ngOnInit
function mountZone (tabDragActive, dropZone = { type: 'relative', relativeTo: other, side: 'left', x: 10, y: 20, w: 30, h: 40 }) {
    const zone = new SplitTabDropZoneComponent({ nativeElement: {} }, { tabDragActive$: tabDragActive.asObservable() })
    zone.parent = { getAllTabs: () => [dragged, other] }
    zone.dropZone = dropZone
    zone.ngOnChanges()
    zone.ngOnInit?.() // optional so the test also runs against versions that subscribe in the constructor
    return zone
}

test('constructing a zone while a drag is in progress does not throw', () => {
    const tabDragActive = new BehaviorSubject(dragged)
    assert.doesNotThrow(() => new SplitTabDropZoneComponent({ nativeElement: {} }, { tabDragActive$: tabDragActive.asObservable() }))
})

test('a zone mounted mid-drag is active without another drag event and deactivates when the drag ends', () => {
    const tabDragActive = new BehaviorSubject(null)
    tabDragActive.next(dragged)
    const zone = mountZone(tabDragActive)
    assert.equal(zone.isActive, true)
    assert.deepEqual([zone.cssLeft, zone.cssTop, zone.cssWidth, zone.cssHeight], ['10%', '20%', '30%', '40%'])

    tabDragActive.next(null)
    assert.equal(zone.isActive, false)
    zone.ngOnDestroy()
})

test('a zone mounted mid-drag stays inactive when it cannot accept the dragged tab', () => {
    const tabDragActive = new BehaviorSubject(other)
    const zone = mountZone(tabDragActive)
    assert.equal(zone.isActive, false)
    zone.ngOnDestroy()
})

test('a zone mounted with no drag in progress activates when a drag starts', () => {
    const tabDragActive = new BehaviorSubject(null)
    const zone = mountZone(tabDragActive)
    assert.equal(zone.isActive, false)

    tabDragActive.next(dragged)
    assert.equal(zone.isActive, true)
    zone.ngOnDestroy()
})
