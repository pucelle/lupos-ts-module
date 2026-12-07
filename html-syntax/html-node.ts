import {TemplateSlotPlaceholder} from './template-slot-placeholder'
import {SELF_CLOSING_TAGS} from './html-token-scanner'
import {generateFingerPrint} from '../utils'
import {Analyzer} from '../analyzer'
import {TemplateBasis} from '../template'


export enum HTMLNodeType {
	Tag,
	Text,
	Comment,
}

/** Attribute names and values */
export interface HTMLAttribute {

	name: string

	/** 
	 * Original attribute value without removing quotes.
	 * Or null if no value, or newly created attr.
	 */
	rawValue: string | null

	/** 
	 * Quotes have been removed.
	 * Note like standard DOM html attribute,
	 * value `null` means had set attr name, but no value existing.
	 */
	value: string | null

	/** Whether raw attribute value has been quoted. */
	quoted: boolean

	/** Whether has been removed. */
	removed?: boolean

	/** Start offset based on template string position. */
	start: number

	/** Start offset based on template string position. */
	end: number

	/** Start offset of attribute name based on template string position. */
	nameStart: number

	/** Start offset of attribute name based on template string position. */
	nameEnd: number

	/** Start offset of attribute value based on template string, includes quotes, be `-1` if has no value. */
	valueStart: number

	/** End offset of attribute value based on template string, includes quotes, be `-1` if has no value. */
	valueEnd: number
}


export class HTMLNode {

	/** Index into the named component constructors of this template. */
	hydrationComponentIndex?: number

	readonly type: HTMLNodeType
	readonly tagName: string | undefined

	/** 
	 * Start offset of node name based on template string position.
	 * For tag node, `start` is the start of tag name.
	 */
	start: number

	/** 
	 * End offset of node based on template string position.
	 * For tag node, `end` is the end of tag name.
	  */
	end: number = -1
	
	/** 
	 * Start offset of tag based on template string position.
	 * For non-tag nodes is always `-1`.
	 */
	tagStart: number = -1

	/** 
	 * End offset of tag based on template string position.
	 * For non-tag nodes is always `-1`.
	 */
	tagEnd: number = -1

	/** 
	 * Start offset of tag name based on template string position.
	 * For non-tag nodes is always `-1`.
	 */
	nameStart: number = -1

	/** 
	 * End offset of tag name based on template string position.
	 * For non-tag nodes is always `-1`.
	 */
	nameEnd: number = -1

	/** 
	 * Start offset of start tag.
	 * For non-tag nodes is always `-1`.
	 */
	closureStart: number = -1

	/** 
	 * End offset of mapped end tag.
	 * For non-tag nodes is always `-1`.
	 */
	closureEnd: number = -1

	/** This text has not been trimmed. */
	text: string | undefined
	
	attrs: HTMLAttribute[] | undefined

	/** Description for text and comment node. */
	desc: string | null = null

	/** All child nodes. */
	children: HTMLNode[] = []

	/* Parent node */
	parent: HTMLNode | null = null

	/** A finger print id, indicates will add more element before current. */
	markerId: string | null = null

	constructor(type: HTMLNodeType, start: number, end: number, tagName?: string, attrs?: HTMLAttribute[], text?: string) {
		this.type = type
		this.start = start
		this.end = end

		if (type === HTMLNodeType.Tag) {
			this.tagStart = start - 1
			this.nameStart = start
			this.closureStart = start - 1
		}

		this.tagName = tagName
		this.attrs = attrs

		if (type === HTMLNodeType.Text || type === HTMLNodeType.Comment) {
			this.text = text ?? ''
		}
		else {
			this.text = undefined
		}

		if (type === HTMLNodeType.Tag
			&& tagName!.startsWith('lu:')
			&& tagName !== 'lu:portal'
		) {
			this.markerId = generateFingerPrint()
		}
	}

	private setParent(parent: HTMLNode | null) {
		this.parent = parent
	}

	get siblingIndex(): number {
		return this.parent!.children.indexOf(this)!
	}

	append(...children: HTMLNode[]) {
		this.children.push(...children)
		children.forEach(c => c.setParent(this))
	}

	prepend(...children: HTMLNode[]) {
		this.children.unshift(...children)
		children.forEach(c => c.setParent(this))
	}

	childAt(index: number): HTMLNode | null {
		return index >= 0 && index < this.children.length ? this.children[index] : null
	}

	before(...siblings: HTMLNode[]) {
		this.parent!.children.splice(this.siblingIndex, 0, ...siblings)
		siblings.forEach(s => s.setParent(this.parent))
	}

	after(...siblings: HTMLNode[]) {
		this.parent!.children.splice(this.siblingIndex + 1, 0, ...siblings)
		siblings.forEach(s => s.setParent(this.parent))
	}

	get previousSibling() {
		return this.parent!.childAt(this.siblingIndex - 1)
	}

	get nextSibling() {
		return this.parent!.childAt(this.siblingIndex + 1)
	}

	get firstChild(): HTMLNode | null {
		return this.childAt(0)
	}

	get lastChild(): HTMLNode | null {
		return this.childAt(this.children.length - 1)
	}

	/** 
	 * Visitor get a node each time, in `parent->child` order.
	 * It map return a callback, call it after visited all descendants.
	 */
	visit(visitor: (node: HTMLNode) => (() => void) | void) {
		let callback = visitor(this)

		for (let child of [...this.children]) {

			// May be removed when walking.
			if (child.parent !== this) {
				continue
			}

			child.visit(visitor)
		}
		
		callback?.()
	}

	/** Remove all child nodes. */
	empty() {
		this.children = []
	}

	/** Removes current node. */
	remove() {
		let index = this.parent!.children.indexOf(this)
		if (index > -1) {
			this.parent!.children.splice(index, 1)
			this.setParent(null)
		}
	}

	/** Remove self, but keep children to replace it's position. */
	removeSelf() {
		let index = this.siblingIndex
		this.parent!.children.splice(index, 1, ...this.children)
		this.setParent(null)
	}

	setAttr(name: string, value: string | null) {
		this.attrs = this.attrs ?? []

		let existingAttr = this.attrs?.find(a => a.name === name)
		if (existingAttr) {
			existingAttr.value = value
		}
		else {
			let attr: HTMLAttribute = {
				name,
				rawValue: null,
				value,
				quoted: true,
				start: this.tagEnd,
				end: this.tagEnd,
				nameStart: this.tagEnd,
				nameEnd: this.tagEnd,
				valueStart: this.tagEnd,
				valueEnd: this.tagEnd,
			}

			this.attrs.push(attr)
		}
	}

	removeAttr(attr: HTMLAttribute) {
		attr.removed = true
	}

	wrapWith(tagName: string, attrs: HTMLAttribute[] = []) {
		let newNode = new HTMLNode(HTMLNodeType.Tag, -1, -1, tagName, attrs)
		let index = this.siblingIndex

		this.parent!.children[index] = newNode
		newNode.setParent(this.parent)
		newNode.append(this)
	}

	/** Append all children to a new node, and append it to self. */
	wrapChildrenWith(tagName: string, attrs: HTMLAttribute[] = []) {
		let newNode = new HTMLNode(HTMLNodeType.Tag, -1, -1, tagName, attrs)
		newNode.append(...this.children)

		this.children = []
		this.append(newNode)
	}

	replaceWith(...nodes: HTMLNode[]) {
		let index = this.siblingIndex
		this.parent!.children.splice(index, 1, ...nodes)

		for (let node of nodes) {
			node.setParent(this.parent)
		}

		this.setParent(null)
	}

	closest(tag: string): HTMLNode | null {
		let node: HTMLNode | null = this

		while (node && node.tagName !== tag) {
			node = node.parent
		}

		return node
	}

	/** Get string which still include slot indices. */
	toReadableString(): string {
		if (this.type === HTMLNodeType.Tag) {
			let tagName = this.tagName!
			let children = this.children

			return `<${tagName}${this.toStringOfAttrs(false)}${children.length === 0 ? ' /' : ''}>`
				+ children.map(child => child.toReadableString()).join('')
				+ (children.length > 0
					? `</${TemplateSlotPlaceholder.isDynamicComponent(tagName) ? '' : tagName}>`
					: ''
				)
		}
		else if (this.type === HTMLNodeType.Text) {
			return this.text ?? ''
		}
		else {
			return `<!--${this.text ?? ''}-->`
		}
	}

	/** Get content string which still include slot indices and text not been trimmed. */
	getContentString(): string {
		return this.children.map(child => child.toReadableString()).join('')
	}

	/** 
	 * Output attribute to string.
	 * `forHTMLOutput` indicates whether should output final code to create elements.
	 */
	toStringOfAttrs(forHTMLOutput: boolean): string {
		let joined: string[] = []

		for (let {name, value, removed, quoted} of this.attrs!) {
			if (forHTMLOutput && removed) {
				continue
			}

			if (value === null) {
				joined.push(name)
			}
			else {
				if (TemplateSlotPlaceholder.isCompleteSlotIndex(value) && !quoted) {
					joined.push(name + "=" + value)
				}
				else if (value.includes('"')) {
					joined.push(name + "='" + value.replace(/[\\']/g, '\\$&') + "'")
				}
				else {
					joined.push(name + '="' + value.replace(/[\\]/g, '\\\\') + '"')
				}
			}
		}

		// For hydration identify as component.
		// Can't directly set this to node attribute, or will be compiled to `$com.el.setAttribute('com', '')`.
		if (forHTMLOutput && TemplateSlotPlaceholder.isComponent(this.tagName!)) {
			let index = this.hydrationComponentIndex
			joined.push(index === undefined ? 'com' : 'com="' + index + '"')
		}

		return joined.map(v => ' ' + v).join('')
	}

	/** Get string for building HTML nodes. */
	toHTMLString(template: TemplateBasis, analyzer: Analyzer): string {
		if (this.type === HTMLNodeType.Tag) {
			let tagName = this.tagName!

			// Flow control
			if (tagName.startsWith('lu:') && tagName !== 'lu:portal') {
				return `<!--${this.markerId ?? ''}-->`
			}

			// Portal
			if (tagName === 'lu:portal') {
				tagName = 'template'
			}

			// Component
			else if (TemplateSlotPlaceholder.isComponent(tagName)) {
				
				// Specifies custom tagName.
				let tagNameAttr = this.attrs!.find(attr => attr.name === 'tagName')
				if (tagNameAttr) {
					tagName = tagNameAttr.value || tagName
				}

				// Get from component static type declaration.
				else {
					let Com = analyzer.getComponentByTagName(tagName, template)
					if (Com) {
						tagName = Com.tagName
					}
					else {
						tagName = 'div'
					}
				}
			}

			if (SELF_CLOSING_TAGS.includes(tagName)) {
				return `<${tagName}${this.toStringOfAttrs(true)} />`
			}

			let contents = this.children.map(child => child.toHTMLString(template, analyzer)).join('')
			return `<${tagName}${this.toStringOfAttrs(true)}>${contents}</${tagName}>`
		}
		else if (this.type === HTMLNodeType.Text) {
			return this.text!
		}
		else {
			return `<!--${this.markerId ?? ''}-->`
		}
	}

	/** Get html string of all the contents. */
	getContentHTMLString(template: TemplateBasis, analyzer: Analyzer) {
		return this.children.map(child => child.toHTMLString(template, analyzer)).join('')
	}
}
