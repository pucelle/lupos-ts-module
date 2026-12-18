import type TS from 'typescript'
import type {Helper} from '../helper'


/** Categories that can safely bypass runtime dispatch. */
type ObjectKind = 'Node' | 'TemplateResult'
export type TemplateContentType = ObjectKind | `${ObjectKind}List` | 'Text'


/** Match the target's slot semantics for both component return types and interpolated values. */
export function identifyTemplateContentType(
	helper: Helper,
	type: TS.Type,
	target: 'html' | 'paint',
	checker?: TS.TypeChecker
): TemplateContentType | null {
	let {ts, types} = helper

	// HTML's numeric hints must keep their existing meaning in precompiled templates.
	if (target === 'html') {
		let text = types.getTypeFullText(type, checker)

		if (text === 'TemplateResult' || text === 'TemplateResult[]') {
			return text === 'TemplateResult' ? 'TemplateResult' : 'TemplateResultList'
		}

		if (text === 'string' || text === 'number' || types.isNonNullableValueType(type)) {
			return 'Text'
		}

		return /^(?:\w*?Element|Node|Comment|Text)$/.test(text) ? 'Node' : null
	}

	// Only the outer Paint slot can be empty. A nullable list member needs recursive resolution.
	let kind: TemplateContentType | null = null
	for (let item of type.isUnion() ? type.types : [type]) {
		if (item.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) {
			continue
		}

		let current: TemplateContentType | null
		if (item.flags & (ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike)) {
			current = 'Text'
		}
		else if (types.isArrayType(item, checker) || checker?.isTupleType(item)) {
			let element = item.getNumberIndexType()
			let member = element && objectKind(element)
			current = member ? `${member}List` : null
		}
		else {
			current = objectKind(item)
		}

		if (!current || kind && kind !== current) {
			return null
		}

		kind = current
	}

	return kind

	/** Every possible member must have the same runtime contract. */
	function objectKind(input: TS.Type): ObjectKind | null {
		let result: ObjectKind | null = null
		
		for (let type of input.isUnion() ? input.types : [input]) {
			let declaration = type.getSymbol()?.declarations?.find(ts.isClassDeclaration)
			if (!declaration) {
				return null
			}

			let kind: ObjectKind | null = null
			for (let base of helper.class.walkSelfAndChainedSuper(declaration)) {
				if (base.name?.text === 'PaintNode' || base.name?.text === 'PaintElement') {
					kind = 'Node'
				}
				else if (base.name?.text === 'CompiledTemplateResult') {
					// Instantiation expressions share a constructor. The maker determines the host.
					let maker = checker?.getTypeArguments(type as TS.TypeReference)[0]
					if (maker?.getSymbol()?.name === 'PaintTemplateMaker') {
						kind = 'TemplateResult'
					}
				}
				else if (base.name?.text === 'PaintCompiledTemplateResult' || base.name?.text === 'PaintTemplateResult') {
					kind = 'TemplateResult'
				}
			}

			if (!kind || result && kind !== result) {
				return null
			}

			result = kind
		}

		return result
	}
}
