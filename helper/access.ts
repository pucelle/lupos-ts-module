import type TS from 'typescript'
import type {AccessNode} from './index'
import type {HelperCore, HelperGroupContext} from './context'


/** Read and write names declared by a class and its ancestors. */
type ObservedMethods = readonly [ReadonlySet<string>, ReadonlySet<string>]


/** A user method may belong to both unions. Array reads depend on the selected writer. */
const enum MemberAccess {
	None = 0,
	Read = 1,
	Write = 2,
	Array = 4,
}


const ARRAY_WRITES = new Set(['push', 'pop', 'unshift', 'shift', 'sort', 'splice', 'reverse', 'fill', 'copyWithin'])


/** Classify accesses using the current Program's declarations. */
export function createAccessHelpers(ts: typeof TS, core: HelperCore, context: HelperGroupContext) {
	const {getText, isPropertyLike, isMethodLike} = core
	const {assign, cls, types, symbol} = context

	// Helpers belong to a Program. A reused SourceFile can resolve differently after an edit.
	let observedMethods = new WeakMap<TS.ClassLikeDeclaration, ObservedMethods | null>()
	let memberAccess = new WeakMap<TS.Declaration, MemberAccess>()

	const access = {

		/** Whether be accessing like `a.b` or `a[b]`. */
		isAccess(node: TS.Node): node is AccessNode {
			return ts.isPropertyAccessExpression(node)
				|| ts.isElementAccessExpression(node)
		},

		/** 
		 * Split an access into its receiver, dependency key, and optional state.
		 * Will try to convert access key to a string pr numeric value.
		 */
		getAccessParts(node: AccessNode): {
			exp: TS.Expression,
			key: string | number | TS.Expression,
			optional: boolean
		} {
			return {
				exp: node.expression,
				key: this.getPropertyKey(node),
				optional: !!node.questionDotToken,
			}
		},

		/** Read the object and dependency key checked by a native own-property call. */
		getOwnPropertyReadAccess(node: TS.CallExpression): {
			exp: TS.Expression,
			key: string | number | TS.Expression,
			keyNode: TS.Expression
		} | null {
			let method = node.expression
			if (!access.isAccess(method)) {
				return null
			}

			let name = access.getPropertyText(method)
			if ((name !== 'hasOwnProperty' && name !== 'hasOwn') || !symbol.isOfTypescriptLib(method)) {
				return null
			}

			let exp: TS.Expression
			let key: TS.Expression | undefined
	
			if (name === 'hasOwnProperty') {
				exp = method.expression
				key = node.arguments[0]
			}
			else if (name === 'hasOwn' && symbol.isOfTypescriptLib(method.expression)
				&& getText(method.expression) === 'Object'
				&& node.arguments.length >= 2
			) {
				exp = node.arguments[0]
				key = node.arguments[1]
			}
			else {
				return null
			}

			if (!key || ts.isSpreadElement(key)) {
				return null
			}

			let dependencyKey = ts.isStringLiteralLike(key)
				? key.text
				: ts.isNumericLiteral(key)
				? Number(key.text)
				: key

			return {
				exp,
				key: dependencyKey,
				keyNode: key,
			}
		},

		/** get accessing property node. */
		getPropertyNode(node: AccessNode): TS.Expression {
			return ts.isPropertyAccessExpression(node)
				? node.name
				: node.argumentExpression
		},

		/** get property accessing property text. */
		getPropertyText(node: AccessNode): string {
			let nameNode = access.getPropertyNode(node)
			return memberName(nameNode)
		},

		/** get property accessing property key, a fixed value or a node. */
		getPropertyKey(node: AccessNode): string | number | TS.Expression {
			if (ts.isPropertyAccessExpression(node)) {
				return node.name.text
			}
			else {
				if (ts.isStringLiteral(node.argumentExpression)) {
					return node.argumentExpression.text
				}
				else if (ts.isNumericLiteral(node.argumentExpression)) {
					return Number(node.argumentExpression.text)
				}
				else {
					return node.argumentExpression
				}
			}
		},

		/** 
		 * `a.b.c` -> `a`.
		 * `a.b!.c` -> `a`
		 * `(a.b as any).c` -> `a`
		 */
		getTopmost(node: AccessNode): TS.Expression {
			let topmost: TS.Expression = node

			while (true) {
				if (access.isAccess(topmost)) {
					topmost = topmost.expression
				}
				else if (ts.isParenthesizedExpression(topmost)) {
					topmost = topmost.expression
				}
				else if (ts.isAsExpression(topmost)) {
					topmost = topmost.expression
				}
				else if (ts.isNonNullExpression(topmost)) {
					topmost = topmost.expression
				}
				else {
					break
				}
			}

			return topmost
		},

		/** Like `a?.b`, or `a?.b.c`. */
		getOptionalChainingExp(node: AccessNode): TS.Expression | null {
			let n: AccessNode = node

			while (true) {
				if (n.questionDotToken) {
					return n.expression
				}

				let exp: TS.Expression = n.expression

				if (ts.isParenthesizedExpression(exp)) {
					exp = exp.expression
				}
				else if (ts.isAsExpression(exp)) {
					exp = exp.expression
				}

				if (access.isAccess(exp)) {
					n = exp
				}
				else {
					break
				}
			}

			return null
		},

		/** Classify spread, iteration and Object helpers once per argument. */
		getAllElementsAccessType(node: TS.Node): 'get' | 'set' | undefined {
			let parent = node.parent
			if (!parent) {
				return undefined
			}

			if (ts.isSpreadElement(parent) || ts.isSpreadAssignment(parent)) {
				return assign.isWithinAssignmentTo(parent) ? 'set' : 'get'
			}
			else if (ts.isForOfStatement(parent)) {
				return parent.expression === node ? 'get' : undefined
			}
			else if (ts.isCallExpression(parent) && ts.isPropertyAccessExpression(parent.expression)
				&& node !== parent.expression && memberName(parent.expression.expression) === 'Object'
			) {
				let name = memberName(parent.expression.name)
				let index = parent.arguments.indexOf(node as TS.Expression)

				if (index >= 0) {
					if (name === 'assign') {
						return index === 0 ? 'set' : 'get'
					}
					else if (name === 'keys' || name === 'values' || name === 'entries') {
						return 'get'
					}
				}
			}

			return undefined
		},

		/** Whether the parent reads the entire value. */
		isAllElementsReadAccess(node: TS.Node): node is TS.Expression {
			return access.getAllElementsAccessType(node) === 'get'
		},

		/** Whether the parent writes the entire value. */
		isAllElementsWriteAccess(node: TS.Node): node is TS.Expression {
			return access.getAllElementsAccessType(node) === 'set'
		},

		/** 
		 * Test whether be `Map` or `Set`, or of `Array`.
		 * Otherwise if resolved type is `MethodsObserved`,
		 * or resolved class implements `MethodsObserved`, returns `true`.
		 */
		isOfElementsAccess(rawNode: AccessNode): boolean {
			let decl = symbol.resolveDeclaration(rawNode, (n: TS.Node) => isMethodLike(n) || isPropertyLike(n))
			if (!decl) {
				return false
			}

			let classDecl = decl.parent
			if (!ts.isClassDeclaration(classDecl) && !ts.isInterfaceDeclaration(classDecl)) {
				return false
			}

			if (!classDecl.name) {
				return false
			}

			let objName = getText(classDecl.name)
			if (objName === 'Map') {
				return true
			}
			else if (objName === 'Set') {
				return true
			}
			else if (objName === 'Array' || objName === 'ReadonlyArray') {
				return true
			}

			// Not validate which method.
			else if (ts.isClassDeclaration(classDecl)) {
				for (let superDecl of cls.walkSelfAndChainedSuper(classDecl)) {
					if (cls.isImplementedOf(superDecl, 'MethodsObserved', 'lupos')) {
						return true
					}
				}
			}

			return false
		},

		/** Preserve read precedence when a method belongs to both observed unions. */
		getElementsAccessType(rawNode: AccessNode): 'get' | 'set' | undefined {
			let flags = classifyDeclarations(symbol.resolveDeclarations(rawNode))
			return flags & MemberAccess.Read ? 'get' : flags & MemberAccess.Write ? 'set' : undefined
		},

		/** Test collection reads independently of writes. */
		isOfElementsReadAccess(rawNode: AccessNode, declarations = symbol.resolveDeclarations(rawNode)): boolean {
			return (classifyDeclarations(declarations) & MemberAccess.Read) !== 0
		},

		/** Test whether calls single element read methods or properties like `Map.get`, `Array.find`. */
		isOfSingleElementReadAccess(rawNode: AccessNode): boolean {
			let decl = symbol.resolveDeclaration(rawNode, (n: TS.Node) => isMethodLike(n) || isPropertyLike(n))
			if (!decl) {
				return false
			}

			let classDecl = decl.parent
			if (!ts.isClassDeclaration(classDecl) && !ts.isInterfaceDeclaration(classDecl)) {
				return false
			}

			if (!classDecl.name) {
				return false
			}

			let objName = getText(classDecl.name)
			let propName = getText(decl.name)
	
			if (objName === 'Map') {
				return propName === 'get'
			}
			else if (objName === 'Array' || objName === 'ReadonlyArray') {
				return propName === 'at' || propName === 'find' || propName === 'findLast'
			}

			return false
		},

		/** Test collection writes independently of reads. */
		isOfElementsWriteAccess(rawNode: AccessNode, declarations = symbol.resolveDeclarations(rawNode)): boolean {
			return (classifyDeclarations(declarations) & MemberAccess.Write) !== 0
		},

		/** Test a literal method name without resolving the same union at each call site. */
		_isOfMethodsObserved(classDecl: TS.ClassDeclaration, propName: string, paramIndex: 0 | 1) {
			return getObservedMethods(classDecl)?.[paramIndex].has(propName) ?? false
		},
	}

	/** Preserve the original spelling when an identifier may contain escapes. */
	function memberName(node: TS.Node): string {
		return ts.isIdentifier(node) && node.pos >= 0 && node.end - node.pos === node.text.length
			? node.text : getText(node)
	}

	/** Match the first readable declaration and the first method, including merged symbols. */
	function classifyDeclarations(declarations: readonly TS.Declaration[] | undefined): MemberAccess {
		let reader: MemberAccess | undefined
		let write = MemberAccess.None
		if (declarations) {
			for (let declaration of declarations) {
				if (isMethodLike(declaration)) {
					let flags = classifyMember(declaration)
					reader ??= flags
					write = flags & MemberAccess.Write
					break
				}
				else if (reader === undefined && isPropertyLike(declaration)) {
					reader = classifyMember(declaration)
				}
			}
		}

		if (reader === undefined) {
			return MemberAccess.None
		}

		if (reader & MemberAccess.Array) {
			return write || MemberAccess.Read
		}

		return (reader & MemberAccess.Read) | write
	}

	/** Cache declaration facts only, since a receiver's observed state is contextual. */
	function classifyMember(decl: TS.NamedDeclaration): MemberAccess {
		let cached = memberAccess.get(decl)
		if (cached !== undefined) {
			return cached
		}

		let owner = decl.parent
		let flags = MemberAccess.None

		if ((ts.isClassDeclaration(owner) || ts.isInterfaceDeclaration(owner)) && owner.name && decl.name) {
			let name = memberName(decl.name)
			switch (memberName(owner.name)) {
				case 'Map':
					if (name === 'set' || name === 'delete' || name === 'clear') {
						flags = MemberAccess.Write
					}
					else if (name === 'get' || name === 'has' || name === 'size'
						|| name === 'keys' || name === 'values' || name === 'entries'
					) {
						flags = MemberAccess.Read
					}
					break

				case 'Set':
					if (name === 'add' || name === 'delete' || name === 'clear') {
						flags = MemberAccess.Write
					}
					else if (name === 'has' || name === 'size' || name === 'keys' || name === 'values') {
						flags = MemberAccess.Read
					}
					break

				case 'Array':
				case 'ReadonlyArray':
					flags = MemberAccess.Array
					if (ARRAY_WRITES.has(name)) {
						flags |= MemberAccess.Write
					}
					break

				default:
					if (ts.isClassDeclaration(owner)) {
						if (access._isOfMethodsObserved(owner, name, 0)) {
							flags |= MemberAccess.Read
						}

						if (access._isOfMethodsObserved(owner, name, 1)) {
							flags |= MemberAccess.Write
						}
					}
			}
		}

		memberAccess.set(decl, flags)
		return flags
	}

	/** Share inherited sets when a subclass adds no methods, including negative lookups. */
	function getObservedMethods(node: TS.ClassLikeDeclaration): ObservedMethods | null {
		let cached = observedMethods.get(node)
		if (cached !== undefined) {
			return cached
		}

		// Break cycles in incomplete class hierarchies during editing.
		observedMethods.set(node, null)

		let parent = cls.getSuper(node)
		let methods = parent ? getObservedMethods(parent) : null
		
		let implemented = cls.getImplements(node).find((item: TS.ExpressionWithTypeArguments) => {
			return getText(item.expression) === 'MethodsObserved'
		})

		if (implemented?.typeArguments) {
			methods = [
				mergeNames(methods?.[0], implemented.typeArguments[0]),
				mergeNames(methods?.[1], implemented.typeArguments[1]),
			]
		}

		observedMethods.set(node, methods)
		return methods
	}

	/** Keep inherited metadata immutable when extending a method union. */
	function mergeNames(inherited: ReadonlySet<string> | undefined, node?: TS.TypeNode) {
		let names = new Set(inherited)
		if (node) {
			for (let name of types.splitUnionTypeToStringList(types.typeOfTypeNode(node))) {
				names.add(name)
			}
		}

		return names
	}

	return {access}
}
