import {Analyzer} from '../../analyzer'
import {LUPOS_KNOWN_INTERNAL_BINDINGS} from '../../complete-data'
import {TemplateBasis, TemplatePart, TemplatePartPiece, TemplatePartPieceType} from '../../template'
import {DiagnosticCode} from '../codes'
import {DiagnosticModifier} from '../diagnostic-modifier'


export function diagnoseBinding(
	piece: TemplatePartPiece,
	part: TemplatePart,
	template: TemplateBasis,
	modifier: DiagnosticModifier,
	analyzer: Analyzer
) {
	let start = template.localOffsetToGlobal(piece.start)
	let length = template.localOffsetToGlobal(piece.end) - start
	let helper = template.helper
	let mainName = part.mainName!

	if (piece.type === TemplatePartPieceType.Name) {
		if (mainName === 'props') {
			let value = template.getPartUniqueValue(part)
			let conditional = part.namePrefix === '?:'
			let first = part.node.attrs?.find(attr => attr.name === ':props' || attr.name === '?:props')

			if (value && helper.ts.isParenthesizedExpression(value)) {
				value = value.expression
			}

			let count = value ? helper.pack.unPackCommaBinaryExpressions(value).length : 0
			if (part.modifiers?.length || count !== (conditional ? 2 : 1) || first && first !== part.attr) {
				modifier.add(start, length, DiagnosticCode.NotAssignable, 'Use one :props binding with a single property bag and an optional ?:props guard.')
			}

			return
		}

		let binding = analyzer.getBindingByName(mainName, template)
		if (!binding && !LUPOS_KNOWN_INTERNAL_BINDINGS[mainName]) {
			modifier.add(start, length, DiagnosticCode.MissingImportOrDeclaration, `Binding class '${mainName}' is not existing.`)
			return
		}

		if (part.namePrefix === '?:') {
			let implementsPart = true
			if (binding) {
				implementsPart = binding.declaration && helper.class.isImplementedOf(binding.declaration, 'Part', 'lupos')
			}
			else if (LUPOS_KNOWN_INTERNAL_BINDINGS[mainName]) {
				implementsPart = LUPOS_KNOWN_INTERNAL_BINDINGS[mainName].implementsPart
			}

			if (!implementsPart) {
				modifier.add(start, length, DiagnosticCode.NotAssignable, `Binding class '${mainName}' must implement 'Part' to work with partial identifier '?:'.`)
			}
		}
	}
}
