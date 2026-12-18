import {LUPOS_BINDING_MODIFIERS} from '../complete-data'
import {HTMLNode, HTMLNodeType, TemplateSlotPlaceholder} from '../html-syntax'
import {getPaintElementInfo, isPaintBinding, rendersPaintContent, TemplateBasis} from '../template'
import {DiagnosticCode} from './codes'
import {DiagnosticModifier} from './diagnostic-modifier'
import {diagnosePaintControls} from './of-parts/control'


/** Shared structural checks for the paint compiler and editor. TypeScript checks typed inputs. */
export function diagnosePaint(template: TemplateBasis, modifier: DiagnosticModifier) {
	diagnosePaintControls(template, modifier)

	template.root.visit(node => {
		let name = node.tagName
		if (node === template.root || !name || name === 'slot' || name.startsWith('lu:')) {
			return
		}

		if (!/^[A-Z][$\w]*$/.test(name) && !TemplateSlotPlaceholder.isDynamicComponent(name)) {
			error(node.nameStart, node.nameEnd, 'Expected a named paint element or a dynamic constructor.')
			return
		}

		let seen = new Set<string>()
		for (let attr of node.attrs ?? []) {
			if (seen.has(attr.name)) {
				error(attr.nameStart, attr.nameEnd, `Duplicate paint attribute '${attr.name}'.`)
			}
			seen.add(attr.name)

			if (attr.name === 'slot') {
				let parent = node.parent
				let info = parent?.tagName ? getPaintElementInfo(template, parent) : null
				if (!attr.value?.trim() || TemplateSlotPlaceholder.hasSlotIndex(attr.value)) {
					error(attr.nameStart, attr.end, 'A paint slot requires a nonempty static name.')
				}
				else if (!info || !info.component || !info.declarations.every(item => rendersPaintContent(template, item))) {
					error(attr.nameStart, attr.end, 'A named slot must be a direct child of a component that renders content.')
				}
			}
			else if (isPaintBinding(attr.name)) {
				let [binding, ...modifiers] = attr.name.split('.')
				if (binding.endsWith(':transition')) {
					let groups = new Set<number>()
					for (let name of modifiers) {
						let group = LUPOS_BINDING_MODIFIERS.transition.find(item => item.name === name)?.group
						if (!group || groups.has(group)) {
							error(attr.nameStart, attr.nameEnd, `Invalid or conflicting transition modifier '${name}'.`)
							break
						}
						groups.add(group)
					}
				}

				if (attr.name.startsWith('?') && (!attr.value || attr.quoted || !TemplateSlotPlaceholder.isCompleteSlotIndex(attr.value))) {
					error(attr.nameStart, attr.end, 'A conditional paint binding requires a guard expression.')
				}
			}
			else if (/^@[\w-]+$/.test(attr.name)) {
				if (!attr.value || attr.quoted || !TemplateSlotPlaceholder.isCompleteSlotIndex(attr.value)) {
					error(attr.nameStart, attr.end, 'A paint event requires a single handler expression.')
				}
			}
			else if (!/^\.[$A-Z_a-z][$\w]*$/.test(attr.name)) {
				error(attr.nameStart, attr.nameEnd, 'Paint attributes must use .property, @event, :binding or ?:binding.')
			}
		}

		if (node.children.length) {
			checkChildren(node, seen)
		}
	})

	/** Text has one scalar input. Only groups can receive actual child nodes. */
	function checkChildren(node: HTMLNode, attributes: Set<string>) {
		let info = getPaintElementInfo(template, node)
		if (info.children.length === 0) {
			return
		}

		if (!info.text) {
			if (info.declarations.length && !info.group) {
				let name = info.index === null ? `<${node.tagName}>` : 'This dynamic paint element'
				error(node.nameStart, node.nameEnd, name + ' cannot contain children.')
			}
			return
		}

		if (attributes.has('.text')) {
			error(node.nameStart, node.nameEnd, 'Use either .text or Text content.')
		}

		for (let child of info.children) {
			if (child.type !== HTMLNodeType.Text) {
				error(child.start, child.end, 'Text accepts only text content.')
				continue
			}

			let parsed = TemplateSlotPlaceholder.parseTemplateContent(child.text!, false, child.start)
			for (let part of parsed.valueIndices ?? []) {
				let type = template.helper.types.getMirroredType(template.valueNodes[part.index])
				let types = type.isUnion() ? type.types : [type]
				if (types.some(item => item.flags & template.helper.ts.TypeFlags.Object)) {
					error(part.start, part.end, 'Text content must be a scalar value.')
				}
			}
		}
	}

	/** Translate placeholder offsets to the original tagged literal. */
	function error(start: number, end: number, message: string) {
		let offset = template.localOffsetToGlobal(start)
		modifier.add(offset, Math.max(1, template.localOffsetToGlobal(end) - offset), DiagnosticCode.InvalidPaintTemplate, message)
	}
}
