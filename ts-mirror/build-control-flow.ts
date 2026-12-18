import type TS from 'typescript'
import {HTMLNode} from '../html-syntax'
import {Helper} from '../helper'
import {ForRenderer, getControlValueIndex, parseForHeader, parseForKey, parseForRenderer} from '../template'


/** Operations shared with the template writer while emitting lexical scopes. */
export interface ControlFlowOutput {

	/** Paint promises must resolve to renderable content. */
	paint?: boolean

	/** Append generated control-flow text. */
	write(text: string): void

	/** Copy an expression with its source mapping. */
	copy(node: TS.Expression): void

	/** Read the current generated text offset. */
	position(): number

	/** Map a generated check back to its expression. */
	check(start: number, node: TS.Expression): void

	/** Suppress original diagnostics replaced by a copied check. */
	exclude(node: TS.Expression): void

	/** Emit checks within a child control scope. */
	children(node: HTMLNode): void

	/** Allocate a unique generated identifier. */
	identifier(): string
}


/** Whether a control node has enough syntax to emit a valid mirror scope. */
export function isMirrorControl(node: HTMLNode, values: TS.Expression[], helper: Helper): boolean {
	if (node.tagName === 'lu:for') {
		return parseForHeader(node, values, helper) !== null || parseForRenderer(node) !== null
	}
	else if (node.tagName === 'lu:else' || node.tagName === 'lu:default' || node.tagName === 'lu:cache') {
		return true
	}
	else {
		return ['lu:if', 'lu:elseif', 'lu:switch', 'lu:case', 'lu:keyed', 'lu:await'].includes(node.tagName!)
			&& conditionOf(node, values) !== null
	}
}

/** Emit the control construct around its component, binding, and expression checks. */
export function buildControlFlow(node: HTMLNode, values: TS.Expression[], helper: Helper, output: ControlFlowOutput) {
	if (node.tagName === 'lu:for') {
		let renderer = parseForRenderer(node)
		
		let iterableIndex = renderer?.iterableIndex ?? parseForHeader(node, values, helper)?.iterableIndex
		if (iterableIndex !== undefined) {
			buildForKey(node, values[iterableIndex], values, output)
		}

		if (renderer) {
			buildForRenderer(renderer, values, output)
		}
		else {
			buildForOf(node, values, helper, output)
		}
	}
	else if (node.tagName === 'lu:await') {
		buildAwait(node, values, output)
	}
	else {
		buildBranch(node, values, output)
	}
}

/** Contextually type key extractors against the full loop item, including destructured loops. */
function buildForKey(node: HTMLNode, iterable: TS.Expression, values: TS.Expression[], output: ControlFlowOutput) {
	let key = parseForKey(node)
	if (!key) {
		return
	}

	let start = output.position()
	output.write('((<T>(items: Iterable<T> | null | undefined, key: keyof T | ((item: T) => unknown) | null | undefined) => {void items; void key;}))((')
	output.copy(iterable)
	output.write('), (')

	if (key.valueIndex === null) {
		output.write(JSON.stringify(key.property))
	}
	else {
		output.copy(values[key.valueIndex])
		output.exclude(values[key.valueIndex])
	}

	output.write('));')
	output.check(start, key.valueIndex === null ? iterable : values[key.valueIndex])
}

/** Infer callback parameters from the iterable without emitting a second body copy. */
function buildForRenderer(renderer: ForRenderer, values: TS.Expression[], output: ControlFlowOutput) {
	let iterable = values[renderer.iterableIndex]
	let callback = values[renderer.rendererIndex]
	let start = output.position()

	output.write('[...(')
	output.copy(iterable)
	output.write(')].map((')
	output.copy(callback)
	output.write('));')
	output.check(start, iterable)
}

/** Model iteration with the iterable resolved in the enclosing scope. */
function buildForOf(node: HTMLNode, values: TS.Expression[], helper: Helper, output: ControlFlowOutput) {
	let header = parseForHeader(node, values, helper)!
	let iterable = values[header.iterableIndex]
	let start = output.position()
	let name = output.identifier()

	output.write(`let ${name} = (`)
	output.copy(iterable)
	output.write(');for (let ')
	output.copy(header.declaration)
	output.write(` of ${name}) {`)
	output.check(start, iterable)

	for (let valueName of header.valueNames) {
		output.write(`void ${valueName.text};`)
	}

	if (header.indexName) {
		output.write('let ')
		output.copy(header.indexName)
		output.write(` = 0; void ${header.indexName.text};`)
	}

	output.exclude(values[header.declarationIndex])
	output.children(node)
	output.write('}')
}

/** Require a promise and map assignment errors back to the supplied expression. */
function buildAwait(node: HTMLNode, values: TS.Expression[], output: ControlFlowOutput) {
	let promise = conditionOf(node, values)!
	let name = output.identifier()
	let start = output.position()

	output.write(`{let ${name}: Promise<${output.paint ? 'import("lupos.paint").PaintPrimitiveRenderResult' : 'unknown'}> = (`)
	output.copy(promise)
	output.write(');')
	output.check(start, promise)
	output.write(`void ${name};`)
	output.children(node)
	output.write('}')
}

/** Preserve branch narrowing without evaluating mirror expressions at runtime. */
function buildBranch(node: HTMLNode, values: TS.Expression[], output: ControlFlowOutput) {
	let tag = node.tagName
	let condition = conditionOf(node, values)
	let previousTag = node.previousSibling?.tagName
	let followsIf = previousTag === 'lu:if' || previousTag === 'lu:elseif'
	let isCase = (tag === 'lu:case' || tag === 'lu:default') && node.parent?.tagName === 'lu:switch'

	if (tag === 'lu:else') {
		output.write(followsIf ? 'else {' : '{')
	}
	else if (isCase) {
		if (tag === 'lu:case') {
			output.write('case (')
			output.copy(condition!)
			output.write('): {')
		}
		else {
			output.write('default: {')
		}
	}
	else if (tag === 'lu:if' || tag === 'lu:elseif' || tag === 'lu:switch') {
		let prefix = tag === 'lu:switch' ? 'switch' : tag === 'lu:elseif' && followsIf ? 'else if' : 'if'
		output.write(`${prefix} (`)
		output.copy(condition!)
		output.write(') {')
	}
	else {
		output.write('{')

		if (condition) {
			output.write('void (')
			output.copy(condition)
			output.write(');')
		}
	}

	output.children(node)
	output.write(isCase ? 'break;}' : '}')
}

/** Read the expression supplied as the control tag's placeholder attribute. */
function conditionOf(node: HTMLNode, values: TS.Expression[]): TS.Expression | null {
	let index = getControlValueIndex(node)

	return index === null ? null : values[index]
}
