import {Analyzer} from '../../analyzer'
import {GESTURE_MODIFIERS, findCompletionDataItem, isGestureEventName, LUPOS_DOM_EVENT_CATEGORIES, LUPOS_DOM_EVENT_MODIFIERS, requiresEventHost} from '../../complete-data'
import {TemplateSlotPlaceholder} from '../../html-syntax'
import {TemplateBasis, TemplatePart, TemplatePartPiece, TemplatePartPieceType} from '../../template'
import {DiagnosticCode} from '../codes'
import {DiagnosticModifier} from '../diagnostic-modifier'


/** Validate event modifiers; names and handlers are checked by the mirror. */
export function diagnoseEvent(
	piece: TemplatePartPiece,
	part: TemplatePart,
	template: TemplateBasis,
	modifier: DiagnosticModifier,
	analyzer: Analyzer
) {
	let start = template.localOffsetToGlobal(piece.start)
	let length = template.localOffsetToGlobal(piece.end) - start
	let mainName = part.mainName!
	let tagName = part.node.tagName!
	let modifiers = part.modifiers!

	let isComponent = TemplateSlotPlaceholder.isComponent(tagName)
	let component = isComponent ? analyzer.getComponentByTagName(tagName, template) : null
	let comEvent = component ? analyzer.getComponentEvent(component, mainName) : null

	// Validate modifiers, `@click.xxx`.
	if (piece.type === TemplatePartPieceType.Modifier) {
		let modifierIndex = piece.modifierIndex!
		let modifierValue = modifiers[modifierIndex]
		let host = !comEvent || requiresEventHost(modifiers)

		if (modifierValue === 'native' && (part.namePrefix === '@@' || isGestureEventName(mainName))) {
			modifier.add(start, length, DiagnosticCode.NotAssignable, "Modifier 'native' requires a DOM event with a single @.")
			return
		}

		if (modifierValue === 'stop' && part.namePrefix === '@@') {
			modifier.add(start, length, DiagnosticCode.NotAssignable, "Modifier 'stop' requires a host event with a single @.")
			return
		}

		if (host && part.namePrefix === '@' && isGestureEventName(mainName)) {
			if (!GESTURE_MODIFIERS.includes(modifierValue) || modifiers.indexOf(modifierValue) !== modifierIndex) {
				modifier.add(start, length, DiagnosticCode.NotAssignable, `Invalid gesture modifier '${modifierValue}'.`)
			}
			return
		}

		if (host && part.namePrefix === '@') {

			// `.passive`, `.stop`, ...
			let beGlobal = !!findCompletionDataItem(LUPOS_DOM_EVENT_MODIFIERS.global, modifierValue)
	
			// `@keydown.enter`, `@click.left`.
			// Not provide control keys completion.
			if (!beGlobal && LUPOS_DOM_EVENT_CATEGORIES[mainName]) {
				let category = LUPOS_DOM_EVENT_CATEGORIES[mainName]
				let inCategory = !!findCompletionDataItem(LUPOS_DOM_EVENT_MODIFIERS[category], modifierValue)

				if (!inCategory) {
					modifier.add(start, length, DiagnosticCode.NotExistOn, `Modifier '${modifierValue}' is not supported by event '${mainName}'.`)
				}
			}
		}
	}
}
