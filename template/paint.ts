import type TS from 'typescript'
import {HTMLNode, HTMLNodeType, TemplateSlotPlaceholder} from '../html-syntax'
import type {TemplateBasis} from './template'


/** Resolve every possible element class, including constructors drawn from a loop. */
export function getPaintElementInfo(template: TemplateBasis, node: HTMLNode) {
	let name = node.tagName!
	let index = TemplateSlotPlaceholder.isDynamicComponent(name)
		? TemplateSlotPlaceholder.getUniqueSlotIndex(name)
		: null

	let declarations = index === null
		? [...template.resolveComponentDeclarations(name)]
		: getConstructedClasses(template, template.valueNodes[index])

	let classes = declarations.map(item => [...template.helper.class.walkSelfAndChainedSuper(item)])
	let hasBase = (name: string) => classes.length > 0 && classes.every(chain => chain.some(item => item.name?.text === name))

	return {
		index,
		declarations,
		group: hasBase('PaintGroup'),
		text: hasBase('Text') && hasBase('TextBlock'),
		component: hasBase('PaintComponent'),
		children: node.children.filter(child => child.type !== HTMLNodeType.Comment),
	}
}


/** Query constructor signatures separately to preserve each member of a union. */
function getConstructedClasses(template: TemplateBasis, value: TS.Expression) {
	let type = template.helper.types.getMirroredType(value)
	let declarations = new Set<TS.ClassDeclaration>()
	for (let member of type.isUnion() ? type.types : [type]) {
		for (let signature of member.getConstructSignatures()) {
			let instance = signature.getReturnType()
			for (let result of instance.isUnion() ? instance.types : [instance]) {
				for (let declaration of result.getSymbol()?.declarations ?? []) {
					if (template.helper.ts.isClassDeclaration(declaration)) {
						declarations.add(declaration)
					}
				}
			}
		}
	}

	return [...declarations]
}


/** A standalone cache accepts one nullable template expression. */
export function getPaintCacheIndex(node: HTMLNode) {
	let content = node.getContentString().trim()
	return TemplateSlotPlaceholder.isCompleteSlotIndex(content)
		? TemplateSlotPlaceholder.getUniqueSlotIndex(content)
		: null
}
