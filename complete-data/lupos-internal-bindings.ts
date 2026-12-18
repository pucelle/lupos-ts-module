/** Known bindings existing in `lupos.html`. */
export const LUPOS_KNOWN_INTERNAL_BINDINGS: Record<string, {name: string, parameterCount: number, implementsPart: boolean}> = {
	class: {name: 'ClassBinding', parameterCount: 1, implementsPart: false},
	html: {name: 'HTMLBinding', parameterCount: 1, implementsPart: false},
	on: {name: 'OnBinding', parameterCount: 2, implementsPart: true},
	props: {name: 'PropsBinding', parameterCount: 1, implementsPart: false},
	ref: {name: 'RefBinding', parameterCount: 3, implementsPart: true},
	style: {name: 'StyleBinding', parameterCount: 1, implementsPart: false},
	transition: {name: 'TransitionBinding', parameterCount: 3, implementsPart: true},
}


/** Paint resolves other binding names in the template's lexical scope. */
export const PAINT_INTERNAL_BINDINGS: typeof LUPOS_KNOWN_INTERNAL_BINDINGS = {
	ref: {name: 'PaintRefBinding', parameterCount: 2, implementsPart: true},
	on: {name: 'PaintOnBinding', parameterCount: 3, implementsPart: true},
	props: {name: 'PaintPropsBinding', parameterCount: 2, implementsPart: false},
	transition: {...LUPOS_KNOWN_INTERNAL_BINDINGS.transition, name: 'PaintTransitionBinding'},
}


/** Map both host-specific constructor names to their template spelling. */
export const LUPOS_KNOWN_INTERNAL_BINDING_NAMES_MAP = new Map(
	[...Object.entries(LUPOS_KNOWN_INTERNAL_BINDINGS), ...Object.entries(PAINT_INTERNAL_BINDINGS)]
		.map(([name, binding]) => [binding.name, name] as const)
)
