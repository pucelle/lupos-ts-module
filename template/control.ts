import {HTMLNode, TemplateSlotPlaceholder} from '../html-syntax'


/** Read the unlabelled expression in a control header, excluding options such as cache. */
export function getControlValueIndex(node: HTMLNode): number | null {
	let attr = node.attrs?.find(attr => TemplateSlotPlaceholder.isCompleteSlotIndex(attr.name))
	return attr ? TemplateSlotPlaceholder.getUniqueSlotIndex(attr.name) : null
}
