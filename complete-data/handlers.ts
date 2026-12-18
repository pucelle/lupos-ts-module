import {LUPOS_BINDING_MODIFIERS} from './lupos-binding-modifiers'
import {LUPOS_DOM_EVENT_MODIFIERS} from './lupos-dom-event-modifiers'
import {LUPOS_GESTURE_EVENTS} from './lupos-gesture-events'


/** 
 * Filter completion items.
 * Must ensure item names are in lower-case.
 */
export function filterCompletionDataItems(items: CompletionDataItem[], label: string): CompletionDataItem[] {
	let lowerLabel = label.toLowerCase()
	return items.filter(item => item.name.startsWith(lowerLabel))
}


/** Find unique completion data item where name fully match. */
export function findCompletionDataItem<T extends CompletionDataItem>(items: T[], name: string): T | undefined {
	return items.find(item => item.name === name)
}


/** Get modifier completion items. */
export function getBindingModifierCompletionItems(mainName: string, modifiers: string[], available: string[] | null) {
	
	// Use known binding modifiers.
	if (!available) {
		available = LUPOS_BINDING_MODIFIERS[mainName]?.map(item => item.name)
	}

	// Filter out existing group when current modifier is empty.
	if (available && LUPOS_BINDING_MODIFIERS[mainName]) {
		let existingGroups = modifiers.map(m => LUPOS_BINDING_MODIFIERS[mainName].find(item => item.name === m)?.group).filter(v => v !== undefined)

		available = available.filter(m => {
			let group = LUPOS_BINDING_MODIFIERS[mainName].find(item => item.name === m)?.group
			if (group === undefined) {
				return true
			}

			return !existingGroups.includes(group)
		})
	}

	if (!available) {
		return []
	}

	// Make modifier completion items by names.
	let items: CompletionDataItem[] = available.map(m => {
		let luposBindingItem = LUPOS_BINDING_MODIFIERS[mainName]?.find(item => item.name === m)

		return {
			name: m,
			description: luposBindingItem?.description || '',
		}
	})

	return items
}


/** Test whether an event name represents a gesture event. */
export function isGestureEventName(name: string): boolean {
	return !!LUPOS_GESTURE_EVENTS.find(item => item.name === name)
}


/** Filters shared by gesture listeners on both hosts. */
export const GESTURE_MODIFIERS = ['once', 'self', 'stop', 'prevent']


/** Mouse and pointer events accept a single ordered combination of control keys. */
const CONTROL_KEYS = ['Ctrl+', 'Alt+', 'Shift+', 'Ctrl+Alt+', 'Ctrl+Shift+', 'Alt+Shift+', 'Ctrl+Alt+Shift+']
	.map(name => ({name, description: 'Require these modifier keys during the event.'}))


/** Paint has no DOM registration phase. An unknown dynamic name can use any input filter. */
export function getPaintEventModifiers(name: string | undefined): CompletionDataItem[] {
	let mouse = !name || /^(?:click|dblclick|contextmenu|mouse(?:down|up|move|over|out|enter|leave)|pointer(?:down|up|move|over|out|enter|leave|cancel)|(?:got|lost)pointercapture)$/.test(name)
	let wheel = !name || name === 'wheel'
	let interaction = mouse || wheel || !!name && (isGestureEventName(name) || /^touch(?:start|move|end|cancel)$/.test(name))
	let items = LUPOS_DOM_EVENT_MODIFIERS.global.filter(item =>
		item.name === 'once' || interaction && GESTURE_MODIFIERS.includes(item.name))

	if (mouse) {
		items.push(...LUPOS_DOM_EVENT_MODIFIERS.mouse, ...CONTROL_KEYS)
	}

	if (wheel) {
		items.push(...LUPOS_DOM_EVENT_MODIFIERS.wheel)
	}

	return items
}


/** Wheel directions and control-key combinations are mutually exclusive within each group. */
export function getPaintModifierGroup(value: string) {
	return value.endsWith('+') ? 'control' : value === 'up' || value === 'down' ? 'direction' : value
}


/** These modifiers require the host element even when a component declares the same event. */
export function requiresEventHost(modifiers: readonly string[] | null): boolean {
	return !!modifiers && (modifiers.includes('native') || modifiers.includes('stop'))
}
