import type TS from 'typescript'
import {Analyzer, LuposComponent} from '../analyzer'
import {HTMLNode, TemplateSlotPlaceholder} from '../html-syntax'
import {TemplateBasis, TemplatePart, TemplatePartType} from '../template'
import {MirrorCapability} from './types'
import {buildBinding} from './build-binding'
import {buildProperty} from './build-property'
import {buildEvent} from './build-event'
import {buildElementExpression} from './build-element'
import {LUPOS_KNOWN_INTERNAL_BINDINGS, requiresEventHost} from '../complete-data'
import {MirrorInsertion, RelativeMapping, MirrorCheck} from './insertion-types'


/** One component element and the generated instance shared by its properties. */
interface ComponentUse {

	/** Template element owning the component instance. */
	node: HTMLNode

	/** Static component name or dynamic placeholder. */
	tagName: string

	/** Resolved component declaration and metadata. */
	component: LuposComponent | undefined

	/** Generated instance identifier shared by the element parts. */
	instanceName: string

	/** Constructor expression for a dynamic component. */
	constructorValue?: TS.Expression
}


/** Operations supported by component constructor name anchors. */
const NAVIGATION_CAPABILITIES: readonly MirrorCapability[] = ['completion', 'definition', 'hover', 'references', 'rename']


/** Build component, property, binding, and event checks within one lexical scope. */
export function buildScope(parts: TemplatePart[], template: TemplateBasis, analyzer: Analyzer, createIdentifier: () => string) {
	let {helper, sourceFile, valueNodes: values} = template
	let paint = template.tagName === 'paint'
	let text = ''
	let mappings: RelativeMapping[] = []
	let checkSpans: MirrorInsertion['checks'] = []
	let sourceDiagnosticExclusions: TS.TextSpan[] = []

	// First pass: allocate one generated instance per component element. Even a
	// property-less `<Card />` gets an instance, making template-only imports and
	// local declarations visible to TypeScript's unused-symbol analysis.
	let componentUses: ComponentUse[] = []
	let componentByNode: Map<HTMLNode, ComponentUse> = new Map()

	allocateComponents()

	let propertyParts = parts.filter(part => part.type === TemplatePartType.Property && !!part.mainName)

	// Every binding use needs its own instance and checked update call.
	let bindingParts = parts.filter(part => {
		return part.type === TemplatePartType.Binding
			&& !!part.mainName
			&& /^[$A-Z_a-z][$\w]*$/.test(part.mainName)
			&& (paint || !!LUPOS_KNOWN_INTERNAL_BINDINGS[part.mainName] || !!analyzer.getBindingByName(part.mainName, template))
	})

	emitComponents()
	emitProperties()
	emitBindings()
	emitEvents()

	return {
		text,
		mappings,
		checks: checkSpans,
		sourceDiagnosticExclusions,
	}

	/** Allocate one instance per component element. */
	function allocateComponents() {
		for (let part of parts) {
			if (part.type !== TemplatePartType.Component && part.type !== TemplatePartType.DynamicComponent) {
				continue
			}

			let tagName = part.node.tagName!
			let component = paint ? undefined : analyzer.getComponentByTagName(tagName, template)
			let named = /^[$A-Z_a-z][$\w]*$/.test(tagName) && part.type === TemplatePartType.Component

			if (part.type !== TemplatePartType.DynamicComponent && (paint ? !named : !component)) {
				continue
			}

			let use: ComponentUse = {
				node: part.node,
				tagName,
				component,
				instanceName: createIdentifier(),
				constructorValue: part.type === TemplatePartType.DynamicComponent
					? values[TemplateSlotPlaceholder.getUniqueSlotIndex(tagName)!] : undefined,
			}

			componentUses.push(use)
			componentByNode.set(part.node, use)
		}

	}

	/** Emit component constructors and navigation anchors. */
	function emitComponents() {
		for (let use of componentUses) {

			// HTML supplies a host at runtime. Paint really invokes a zero-argument constructor.
			let checkStart = text.length
			text += `let ${use.instanceName} = new `
			let componentStart = text.length

			text += use.constructorValue
				? `(${sourceFile.text.slice(use.constructorValue.getStart(sourceFile), use.constructorValue.getEnd())})`
				: use.tagName

			let componentEnd = text.length
			text += paint ? '() satisfies import("lupos.paint").PaintElement;' : '();'

			if (paint) {
				// Property-less tags still use the generated instance as a child.
				text += `void ${use.instanceName};`
				let fallbackStart = template.localOffsetToGlobal(use.node.nameStart)
				let fallbackEnd = template.localOffsetToGlobal(use.node.nameEnd)
				checkSpans.push({start: checkStart, end: text.length, fallbackStart, fallbackEnd})

				mappings.push({
					start: checkStart,
					end: text.length,
					originalStart: fallbackStart,
					originalEnd: fallbackEnd,
					kind: 'scaffold',
					capabilities: ['diagnostic'],
				})
			}

			// The parentheses around a dynamic constructor are synthetic.
			let dynamic = !!use.constructorValue
			if (dynamic) {
				let value = use.constructorValue!
				sourceDiagnosticExclusions.push({start: value.getStart(sourceFile), length: value.getWidth(sourceFile)})
			}

			mappings.push({
				start: dynamic ? componentStart + 1 : componentStart,
				end: dynamic ? componentEnd - 1 : componentEnd,
				originalStart: use.constructorValue?.getStart(sourceFile) ?? template.localOffsetToGlobal(use.node.nameStart),
				originalEnd: use.constructorValue?.getEnd() ?? template.localOffsetToGlobal(use.node.nameEnd),
				kind: dynamic ? 'copied-expression' : 'symbol-anchor',
				capabilities: dynamic ? [...NAVIGATION_CAPABILITIES, 'diagnostic'] : NAVIGATION_CAPABILITIES,
			})

			if (!use.constructorValue) {
				writeComponentAnchor(use, use.node.nameStart, use.node.nameEnd, ['diagnostic'])
				writeClosingComponentAnchor(use)
			}
		}

	}

	/** Emit the closing tag as another reference to the component symbol. */
	function writeClosingComponentAnchor(use: ComponentUse) {
		let closingEnd = use.node.closureEnd
		let closingStart = closingEnd - use.tagName.length

		if (closingEnd < 0 || template.content.slice(closingStart, closingEnd) !== use.tagName) {
			return
		}

		writeComponentAnchor(use, closingStart, closingEnd, NAVIGATION_CAPABILITIES)
	}

	/** Check runtime component values separately from generated constructor calls. */
	function writeComponentAnchor(
		use: ComponentUse,
		start: number,
		end: number,
		capabilities: readonly MirrorCapability[]
	) {

		text += 'void '
		let mirrorStart = text.length
		text += use.tagName

		mappings.push({
			start: mirrorStart,
			end: text.length,
			originalStart: template.localOffsetToGlobal(start),
			originalEnd: template.localOffsetToGlobal(end),
			kind: 'symbol-anchor',
			capabilities,
		})

		text += ';'
	}

	/** Emit property assignments against component or element instances. */
	function emitProperties() {
		let elementsByNode: Map<HTMLNode, string> = new Map()

		for (let part of propertyParts) {
			let component = componentByNode.get(part.node)

			// Match PropertySlotParser: '..' forces the component; '.' prefers an
			// existing component member and otherwise assigns to its attached element.
			let target = component && (paint || part.namePrefix === '..'
				|| component.component && helper.types.typeOf(component.component.declaration).getProperty(part.mainName!))
				? component.instanceName : elementsByNode.get(part.node)

			if (!target) {

				// Leave unresolved component tags to the structural component diagnostic.
				if (!component && (paint || TemplateSlotPlaceholder.isComponent(part.node.tagName!))) {
					continue
				}

				target = createIdentifier()
				text += `let ${target} = ${buildElementExpression(part.node, template, component?.instanceName)};`
				elementsByNode.set(part.node, target)
			}

			appendCheck(buildProperty(part, template, sourceFile, target), part)
		}
	}

	/** Emit binding updates in attribute order. */
	function emitBindings() {
		let previousBindings: Map<HTMLNode, string> = new Map()

		for (let part of bindingParts) {
			let instanceName = createIdentifier()

			let check = buildBinding(part, template, analyzer, instanceName,
				componentByNode.get(part.node)?.instanceName, previousBindings.get(part.node), createIdentifier)

			appendCheck(check, part)
			
			if (template.tagName !== 'paint' || part.mainName !== 'ref') {
				previousBindings.set(part.node, instanceName)
			}
		}
	}

	/** Route declared component events to on, and other events to the element. */
	function emitEvents() {
		for (let part of parts) {
			if (part.type !== TemplatePartType.Event || !part.mainName) {
				continue
			}

			let component = componentByNode.get(part.node)

			if (!component && (paint || TemplateSlotPlaceholder.isComponent(part.node.tagName!))) {
				continue
			}

			let beComponentEvent = !!component && (paint || part.namePrefix === '@@')

			// A native listener always receives the host element's event.
			if (component && !beComponentEvent && !requiresEventHost(part.modifiers)) {
				let declarations = template.resolveComponentDeclarations(part.node.tagName!)
				
				beComponentEvent = [...declarations].some(declaration => {
					let candidate = analyzer.getComponentByDeclaration(declaration)
					return !!candidate && !!analyzer.getComponentEvent(candidate, part.mainName!)
				})
			}

			appendCheck(buildEvent(part, template, component?.instanceName, beComponentEvent), part)
		}
	}

	/** Append a mapped check and suppress its original diagnostic copy. */
	function appendCheck(check: MirrorCheck, part: TemplatePart) {
		let checkStart = text.length
		text += check.text

		mappings.push(...check.mappings.map(mapping => ({
			...mapping,
			start: mapping.start + checkStart,
			end: mapping.end + checkStart,
		})))

		checkSpans.push({
			start: checkStart,
			end: text.length,
			fallbackStart: check.fallbackStart,
			fallbackEnd: check.fallbackEnd
		})

		let value = template.getPartUniqueValue(part)

		if (value) {
			sourceDiagnosticExclusions.push({
				start: value.getStart(sourceFile),
				length: value.getWidth(sourceFile)
			})
		}
	}
}
