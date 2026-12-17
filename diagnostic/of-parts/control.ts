import {TemplateBasis, TemplatePart, TemplatePartPiece, getControlValueIndex, getPaintCacheIndex, parseForHeader, parseForRenderer} from '../../template'
import {DiagnosticModifier} from '../diagnostic-modifier'
import {HTMLNodeType, TemplateSlotPlaceholder} from '../../html-syntax'
import {LUPOS_FLOW_CONTROL_TAGS} from '../../complete-data'
import {DiagnosticCode} from '../codes'


/** Controls supported by the paint emitter. */
const PAINT_CONTROLS = new Set([
	'lu:if', 'lu:elseif', 'lu:else', 'lu:for', 'lu:keyed', 'lu:switch', 'lu:case', 'lu:default', 'lu:cache', 'lu:await', 'slot',
])


/** Validate paint control syntax before splitting a template into independent makers. */
export function diagnosePaintControls(template: TemplateBasis, modifier: DiagnosticModifier) {
	template.root.visit(node => {
		let tag = node.tagName
		if (!tag || tag !== 'slot' && !tag.startsWith('lu:')) {
			return
		}

		let start = node.nameStart
		let end = node.nameEnd
		if (!PAINT_CONTROLS.has(tag)) {
			report(start, end, `Unsupported paint control <${tag}>.`)
			return
		}
		if (tag !== 'slot') {
			diagnoseControl({start, end}, {node}, template, modifier)
		}
		if (tag === 'lu:for') {
			return
		}
		if (tag === 'lu:cache' && getPaintCacheIndex(node) === null) {
			report(start, end, '<lu:cache> requires a single template expression.')
		}

		let named = false
		let condition = false
		let cache = false
		let cacheable = tag === 'lu:if' || tag === 'lu:keyed' || tag === 'lu:switch'
		for (let attr of node.attrs ?? []) {
			if (tag === 'slot' && attr.name === 'name' && !named && attr.value?.trim()
				&& !TemplateSlotPlaceholder.hasSlotIndex(attr.value)
			) {
				named = true
			}
			else if (cacheable && attr.name === 'cache' && !cache && attr.value === null) {
				cache = true
			}
			else if (tag !== 'slot' && tag !== 'lu:cache' && !condition
				&& TemplateSlotPlaceholder.isCompleteSlotIndex(attr.name) && attr.value === null
			) {
				condition = true
			}
			else {
				report(attr.nameStart, attr.end, `Unsupported attribute on <${tag}>.`)
			}
		}
	})

	/** Report the original control or attribute in the source file. */
	function report(start: number, end: number, message: string) {
		let offset = template.localOffsetToGlobal(start)
		modifier.add(offset, template.localOffsetToGlobal(end) - offset, DiagnosticCode.InvalidPaintTemplate, message)
	}
}


/** Validate the shared control header and sibling relationships. */
export function diagnoseControl(
	piece: Pick<TemplatePartPiece, 'start' | 'end'>,
	part: Pick<TemplatePart, 'node'>,
	template: TemplateBasis,
	modifier: DiagnosticModifier
) {
	let start = template.localOffsetToGlobal(piece.start)
	let length = template.localOffsetToGlobal(piece.end) - start
	let tagName = part.node.tagName!

	if (!LUPOS_FLOW_CONTROL_TAGS.find(item => item.name === tagName)) {
		modifier.add(start, length, DiagnosticCode.ControlTagNotValid, `'<${tagName}>' is not a valid control tag.`)
	}
	
	if (tagName === 'lu:await') {
		diagnoseAwait(part, start, length, template, modifier)
	}

	else if (tagName === 'lu:for') {
		diagnoseFor(part, start, length, template, modifier)
	}

	else if (tagName === 'lu:if') {
		diagnoseIf(part, start, length, template, modifier)
	}
	else if (tagName === 'lu:elseif') {
		diagnoseElseIf(part, start, length, template, modifier)
	}
	else if (tagName === 'lu:else') {
		diagnoseElse(part, start, length, template, modifier)
	}

	else if (tagName === 'lu:keyed') {
		diagnoseKeyed(part, start, length, template, modifier)
	}

	else if (tagName === 'lu:cache') {}

	else if (tagName === 'lu:switch') {
		diagnoseSwitch(part, start, length, template, modifier)
	}
	else if (tagName === 'lu:case') {
		diagnoseCase(part, start, length, template, modifier)
	}
	else if (tagName === 'lu:default') {
		diagnoseDefault(part, start, length, template, modifier)
	}
}


function diagnoseAwait(
	part: Pick<TemplatePart, 'node'>,
	start: number,
	length: number,
	_template: TemplateBasis,
	modifier: DiagnosticModifier
) {
	let promiseIndex = getControlValueIndex(part.node)
	if (promiseIndex === null) {
		modifier.add(start, length, DiagnosticCode.MissingArgument, `'<lu:await \${...}>' must accept a parameter as promise to await.`)
		return
	}
}


function diagnoseFor(
	part: Pick<TemplatePart, 'node'>,
	start: number,
	length: number,
	template: TemplateBasis,
	modifier: DiagnosticModifier
) {
	let keyAttributes = part.node.attrs?.filter(attr => attr.name === 'key') ?? []

	let invalidKey = keyAttributes.some(attr => {
		return attr.value === null
			|| !!TemplateSlotPlaceholder.getSlotIndices(attr.value)?.length
				&& !TemplateSlotPlaceholder.isCompleteSlotIndex(attr.value)
	})

	if (keyAttributes.length > 1 || invalidKey) {
		modifier.add(start, length, DiagnosticCode.NotAssignable,
			"The loop 'key' must be one property name or one function type key extractor.")
	}

	if (!parseForHeader(part.node, template.valueNodes, template.helper) && !parseForRenderer(part.node)) {
		modifier.add(start, length, DiagnosticCode.MissingArgument,
			"Use '<lu:for ${item} of ${list}>', '<lu:for ${item, index} of ${list}>', '<lu:for ${[key, value]} of ${list}>', or '<lu:for ${list}>${render}</lu:for>'.")
	}
}


function diagnoseIf(
	part: Pick<TemplatePart, 'node'>,
	start: number,
	length: number,
	_template: TemplateBasis,
	modifier: DiagnosticModifier
) {
	let conditionIndex = getControlValueIndex(part.node)
	if (conditionIndex === null) {
		modifier.add(start, length, DiagnosticCode.MissingArgument, `'<lu:if \${...}>' must accept a parameter as condition.`)
		return
	}
}


function diagnoseElseIf(
	part: Pick<TemplatePart, 'node'>,
	start: number,
	length: number,
	_template: TemplateBasis,
	modifier: DiagnosticModifier
) {
	let conditionIndex = getControlValueIndex(part.node)
	if (conditionIndex === null) {
		modifier.add(start, length, DiagnosticCode.MissingArgument, `'<lu:elseif \${...}>' must accept a parameter as condition.`)
		return
	}

	let previousNode = part.node.previousSibling
	if (!previousNode || (previousNode.tagName !== 'lu:if' && previousNode.tagName !== 'lu:elseif')) {
		modifier.add(start, length, DiagnosticCode.ControlTagMustFollowSpecified, `'<lu:elseif>' must follow '<lu:if>' or '<lu:elseif>'.`)
		return
	}
}


function diagnoseElse(
	part: Pick<TemplatePart, 'node'>,
	start: number,
	length: number,
	_template: TemplateBasis,
	modifier: DiagnosticModifier
) {
	let conditionIndex = getControlValueIndex(part.node)
	if (conditionIndex !== null) {
		modifier.add(start, length, DiagnosticCode.MissingArgument, `'<lu:else \${...}>' can not accept any condition parameter.`)
		return
	}

	let previousNode = part.node.previousSibling
	if (!previousNode || (previousNode.tagName !== 'lu:if' && previousNode.tagName !== 'lu:elseif')) {
		modifier.add(start, length, DiagnosticCode.ControlTagMustFollowSpecified, `'<lu:else>' must follow '<lu:if>' or '<lu:elseif>'.`)
		return
	}
}


function diagnoseKeyed(
	part: Pick<TemplatePart, 'node'>,
	start: number,
	length: number,
	_template: TemplateBasis,
	modifier: DiagnosticModifier
) {
	let conditionIndex = getControlValueIndex(part.node)
	if (conditionIndex === null) {
		modifier.add(start, length, DiagnosticCode.MissingArgument, `'<lu:keyed \${...}>' must accept a parameter as key.`)
		return
	}
}


function diagnoseSwitch(
	part: Pick<TemplatePart, 'node'>,
	start: number,
	length: number,
	template: TemplateBasis,
	modifier: DiagnosticModifier
) {
	let conditionIndex = getControlValueIndex(part.node)
	if (conditionIndex === null) {
		modifier.add(start, length, DiagnosticCode.MissingArgument, `'<lu:switch \${...}>' must accept a parameter as switch expression.`)
		return
	}

	for (let child of part.node.children) {
		if (child.type !== HTMLNodeType.Tag || (child.tagName !== 'lu:case' && child.tagName !== 'lu:default')) {
			let start = template.localOffsetToGlobal(child.start)
			let length = template.localOffsetToGlobal(child.end) - start

			modifier.add(start, length, DiagnosticCode.ControlTagMustContainSpecified, `'<lu:switch>' can only contain '<lu:case>' or '<lu:default>'.`)
			return
		}
	}
}


function diagnoseCase(
	part: Pick<TemplatePart, 'node'>,
	start: number,
	length: number,
	_template: TemplateBasis,
	modifier: DiagnosticModifier
) {
	let conditionIndex = getControlValueIndex(part.node)
	if (conditionIndex === null) {
		modifier.add(start, length, DiagnosticCode.MissingArgument, `'<lu:case \${...}>' must accept a parameter as case condition.`)
		return
	}

	let parentNode = part.node.parent
	if (!parentNode || parentNode.tagName !== 'lu:switch') {
		modifier.add(start, length, DiagnosticCode.ControlTagMustBeContainedIn, `'<lu:case>' must be contained in '<lu:switch>'.`)
		return
	}
}


function diagnoseDefault(
	part: Pick<TemplatePart, 'node'>,
	start: number,
	length: number,
	_template: TemplateBasis,
	modifier: DiagnosticModifier
) {
	let conditionIndex = getControlValueIndex(part.node)
	if (conditionIndex !== null) {
		modifier.add(start, length, DiagnosticCode.MissingArgument, `'<lu:default \${...}>' can not accept any condition parameter.`)
		return
	}

	let parentNode = part.node.parent
	if (!parentNode || parentNode.tagName !== 'lu:switch') {
		modifier.add(start, length, DiagnosticCode.ControlTagMustBeContainedIn, `'<lu:default>' must be contained in '<lu:switch>'.`)
		return
	}

	let nextNode = part.node.nextSibling
	if (nextNode) {
		modifier.add(start, length, DiagnosticCode.ControlTagMustBeLastChild, `'<lu:default>' must be the last child of '<lu:switch>'.`)
		return
	}
}
