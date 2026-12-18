import type TS from 'typescript'
import {Analyzer} from '../analyzer'
import {Helper} from '../helper'
import {DiagnosticModifier, diagnosePaint, TemplateDiagnostics} from '../diagnostic'
import {HTMLNode, HTMLNodeType, HTMLRoot, TemplateSlotPlaceholder} from '../html-syntax'
import {ScopeTree} from '../scope'
import {getPaintCacheIndex, TemplateBasis, TemplatePart, TemplatePartParser, TemplatePartType} from '../template'
import {buildScope} from './build-scope'
import {buildControlFlow, isMirrorControl} from './build-control-flow'
import {ALL_CAPABILITIES} from './mirror-builder'
import {MirrorInsertion, RelativeMapping} from './insertion-types'


/** Concrete template basis for non-mutating semantic parsing. */
class MirrorTemplate extends TemplateBasis {}


/**
 * Build the prefix that wraps a single `html`, `svg` or `paint` expression.
 *
 * Conceptually:
 * `( (() => { let i = new Card(); i.count = value })(), html`...` )`
 *
 * The original tagged template is the final comma operand, so the mirror keeps
 * its value and contextual type. The IIFE supplies a statement scope for
 * reusable component instances without introducing names into user scope.
 */
export function buildTemplateInsertion(
	node: TS.TaggedTemplateExpression,
	helper: Helper,
	scopeTree: ScopeTree,
	analyzer: Analyzer,
	createIdentifier: () => string
): MirrorInsertion | null {

	// Resolve aliases as well as direct imports, and ignore unrelated tagged
	// templates so ordinary TypeScript files do not acquire mirror scaffolding.
	let imported = helper.symbol.resolveImport(node.tag)

	let html = imported?.moduleName === 'lupos.html' && (imported.memberName === 'html' || imported.memberName === 'svg')
	let paint = imported?.moduleName === 'lupos.paint' && imported.memberName === 'paint'
	if (!imported || !html && !paint) {
		return null
	}

	let template = parseMirrorTemplate(node, imported.memberName as 'html' | 'svg' | 'paint', helper, scopeTree)
	let {root, valueNodes: values} = template
	let commentValueIndices = getCommentValueIndices(root)

	// Parsing is non-mutating. Parts are collected first because component tags
	// must own the property parts reported later for the same HTML node.
	let parts: TemplatePart[] = []

	let parser = new TemplatePartParser(root, values, false, part => {
		parts.push(part)
	}, helper)

	parser.parse()
	return buildTemplateChecks(node, template, parts, commentValueIndices, analyzer, createIdentifier)
}


/** Provide paint syntax and structure diagnostics even when an editor never emits JavaScript. */
export function getPaintTemplateDiagnostics(ts: typeof TS, program: TS.Program, sourceFile: TS.SourceFile) {
	if (!sourceFile.text.includes('lupos.paint')) {
		return []
	}

	let analyzer = Analyzer.ofContext(ts, program)
	let {helper} = analyzer
	let scopeTree = new ScopeTree(helper)
	let diagnostics = new TemplateDiagnostics(analyzer)
	let modifier = new DiagnosticModifier(helper)

	TemplateSlotPlaceholder.initialize(ts)
	scopeTree.visitSourceFile(sourceFile)
	modifier.setSourceFile(sourceFile)

	/** Visit nested expressions as well as top-level paint literals. */
	function visit(node: TS.Node) {
		if (ts.isTaggedTemplateExpression(node)) {
			let imported = helper.symbol.resolveImport(node.tag)
			if (imported?.moduleName === 'lupos.paint' && imported.memberName === 'paint') {
				let template = parseMirrorTemplate(node, 'paint', helper, scopeTree)
				diagnostics.diagnoseHTMLSyntax(template, modifier)
				diagnosePaint(template, modifier)
			}
		}

		ts.forEachChild(node, visit)
	}

	visit(sourceFile)
	return modifier.getModified([])
}


/** Preserve source positions for both the language service and compiler checks. */
function parseMirrorTemplate(
	node: TS.TaggedTemplateExpression,
	tag: 'html' | 'svg' | 'paint',
	helper: Helper,
	scopeTree: ScopeTree
) {
	let {string, mapper} = TemplateSlotPlaceholder.toTemplateContent(node.template)
	let values = TemplateSlotPlaceholder.extractTemplateValues(node.template)
	let root = HTMLRoot.fromString(string)
	return new MirrorTemplate(tag, node.template, string, root, values, mapper, scopeTree, helper)
}


/** Collect interpolations located inside HTML comments. */
function getCommentValueIndices(root: HTMLRoot): number[] {
	let indices: number[] = []

	root.visit(node => {
		if (node.type === HTMLNodeType.Comment) {
			indices.push(...TemplateSlotPlaceholder.getSlotIndices(node.text ?? '') ?? [])
		}
	})

	return indices
}


/** Emit semantic checks in the lexical scopes established by control tags. */
function buildTemplateChecks(
	node: TS.TaggedTemplateExpression,
	template: TemplateBasis,
	parts: TemplatePart[],
	commentValueIndices: number[],
	analyzer: Analyzer,
	createIdentifier: () => string
): MirrorInsertion | null {
	let {sourceFile, helper, valueNodes: values} = template

	// A leading parenthesis can turn the preceding line into a call in semicolon-free code.
	// Keep standalone templates as single statements, including unbraced control bodies.
	let prefix = helper.ts.isExpressionStatement(node.parent) ? 'void ((() => {' : '((() => {'
	let text = prefix
	let mappings: RelativeMapping[] = []
	let checkSpans: MirrorInsertion['checks'] = []
	
	let sourceDiagnosticExclusions: TS.TextSpan[] = commentValueIndices.map(index => {
		let value = values[index]

		return {
			start: value.getStart(sourceFile),
			length: value.getWidth(sourceFile),
		}
	})

	let controlNodes = new Set(
		parts.filter(part => {
			return part.type === TemplatePartType.FlowControl
				&& isMirrorControl(part.node, values, helper)
		}).map(part => part.node)
	)

	let allParts = parts

	emitScope(null)

	if (text === prefix && sourceDiagnosticExclusions.length === 0) {
		return null
	}

	// Close and invoke the IIFE, then leave a comma for the original template.
	text += '})(),'

	return {
		offset: node.getStart(sourceFile),
		endOffset: node.getEnd(),
		text,
		mappings,
		checks: checkSpans,
		sourceDiagnosticExclusions,
	}

	/** Emit checks and child controls within one lexical scope. */
	function emitScope(scope: HTMLNode | null) {
		let parts = allParts.filter(part => closestControl(part.node) === scope)
		let checks = buildScope(parts, template, analyzer, createIdentifier)
		let offset = text.length
		text += checks.text

		mappings.push(...checks.mappings.map(mapping => ({
			...mapping,
			start: mapping.start + offset,
			end: mapping.end + offset,
		})))

		checkSpans.push(...checks.checks.map(check => ({
			...check,
			start: check.start + offset,
			end: check.end + offset,
		})))

		sourceDiagnosticExclusions.push(...checks.sourceDiagnosticExclusions)

		if (scope?.tagName === 'lu:cache' && template.tagName === 'paint') {
			let index = getPaintCacheIndex(scope)
			if (index !== null) {
				text += '((_: import("lupos.paint").PaintCompiledTemplateResult | null | undefined) => {})(('
				copy(values[index])
				text += '));'
			}
		}
		else if (scope || template.tagName === 'paint') {
			emitUncheckedValues(parts, !!scope)
		}

		emitControls(scope)
	}

	/** Copy content and ordinary attribute values not covered by part checks. */
	function emitUncheckedValues(parts: TemplatePart[], nested: boolean) {

		// Content and ordinary attribute expressions also need the loop's lexical scope.
		let checked = new Set(
			parts.filter(part => {
				return part.type === TemplatePartType.Binding
					|| template.tagName === 'paint' && part.type === TemplatePartType.DynamicComponent
					|| part.type === TemplatePartType.Property
					|| part.type === TemplatePartType.Event
				}
			).flatMap(part => !part.strings ? part.valueIndices?.map(v => v.index) ?? [] : [])
		)

		for (let part of parts) {
			if (controlNodes.has(part.node)) {
				continue
			}

			let content = template.tagName === 'paint'
				&& (part.type === TemplatePartType.Content || part.type === TemplatePartType.SlottedText)
			
			if (!nested && !content) {
				continue
			}

			let indices = part.valueIndices?.map(value => value.index) ?? []

			if (part.type === TemplatePartType.FlowControl) {
				indices.push(
					...(part.node.attrs ?? []).flatMap(
						attr =>
							TemplateSlotPlaceholder.isCompleteSlotIndex(attr.name)
								? [TemplateSlotPlaceholder.getUniqueSlotIndex(attr.name)!]
								: []
					)
				)
			}

			for (let index of indices) {
				if (checked.has(index)) {
					continue
				}

				checked.add(index)
				if (content) {
					text += '((_: import("lupos.paint").PaintRenderResult) => {})(('
					copy(values[index])
					text += '));'
				}
				else {
					text += 'void ('
					copy(values[index])
					text += ');'
				}
			}
		}
	}

	/** Emit child control statements and their source diagnostic mappings. */
	function emitControls(scope: HTMLNode | null) {
		for (let control of controlNodes) {
			if (closestControl(control) !== scope) {
				continue
			}

			buildControlFlow(control, values, helper, {
				write: value => { text += value },
				copy,
				position: () => text.length,
				check: (start, node) => {
					mappings.push({
						start,
						end: text.length,
						originalStart: node.getStart(sourceFile),
						originalEnd: node.getEnd(),
						kind: 'scaffold',
						capabilities: ['diagnostic']
					})

					checkSpans.push({
						start,
						end: text.length,
						fallbackStart: node.getStart(sourceFile),
						fallbackEnd: node.getEnd()
					})
				},
				exclude: node => {
					sourceDiagnosticExclusions.push({
						start: node.getStart(sourceFile),
						length: node.getWidth(sourceFile)
					})
				},
				children: emitScope,
				identifier: createIdentifier,
				paint: template.tagName === 'paint',
			})
		}
	}

	/** Find the nearest enclosing mirrored control scope. */
	function closestControl(node: HTMLNode): HTMLNode | null {
		for (let parent = node.parent; parent; parent = parent.parent) {
			if (controlNodes.has(parent)) {
				return parent
			}
		}

		return null
	}

	/** Copy an expression and suppress diagnostics from its original occurrence. */
	function copy(value: TS.Expression) {
		let start = text.length
		text += sourceFile.text.slice(value.getStart(sourceFile), value.getEnd())

		mappings.push({
			start,
			end: text.length,
			originalStart: value.getStart(sourceFile),
			originalEnd: value.getEnd(),
			kind: 'copied-expression',
			capabilities: ALL_CAPABILITIES
		})

		sourceDiagnosticExclusions.push({start: value.getStart(sourceFile), length: value.getWidth(sourceFile)})
	}
}
