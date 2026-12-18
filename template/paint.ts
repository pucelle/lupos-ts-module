import type TS from 'typescript'
import {HTMLNode, HTMLNodeType, TemplateSlotPlaceholder} from '../html-syntax'
import type {TemplateBasis} from './template'
import {identifyTemplateContentType} from './content-type'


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


/** Only literal names can be used to partition caller content at compile time. */
export function getPaintSlotName(node: HTMLNode, outlet = false) {
	let attr = node.attrs?.find(item => item.name === (outlet ? 'name' : 'slot'))
	return attr?.value ?? ''
}


/** The same classification drives direct placement and projection validation. */
export function rendersPaintContent(template: TemplateBasis, element: TS.ClassDeclaration) {
	for (let declaration of template.helper.class.walkSelfAndChainedSuper(element)) {
		if (declaration.name?.text === 'PaintComponent') {
			break
		}
		if (template.helper.class.getMethod(declaration, 'render', false)) {
			return true
		}
	}

	return false
}


/** A binding's first comma-separated expression is its guard when using ?:name. */
export function getPaintBindingArguments(template: TemplateBasis, value: TS.Expression) {
	let expression = template.helper.ts.isParenthesizedExpression(value) ? value.expression : value
	return template.helper.pack.unPackCommaBinaryExpressions(expression)
}


/** Keep uncertain or heterogeneous inputs on the recursive runtime path. */
export function getPaintContentType(template: TemplateBasis, value: TS.Expression) {
	let {types} = template.helper
	return identifyTemplateContentType(template.helper, types.getMirroredType(value), 'paint', types.getMirroredTypeChecker(value))
}


/** Paint supports lexical bindings and modifiers on its built-in transition binding. */
export function isPaintBinding(name: string) {
	return /^\??:[$A-Z_a-z][$\w]*$/.test(name) || /^\??:transition\./.test(name)
}
