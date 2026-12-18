import type TS from 'typescript'
import {Scope} from './scope'
import {Helper} from '../helper'


type ScopeConstructor<S extends Scope> = {
	new(...params: any[]): S
}


/** Build a tree of scopes. */
export class ScopeTree<S extends Scope = Scope> {

	readonly Scope: ScopeConstructor<S>
	readonly helper: Helper
	readonly ts: typeof TS

	/** Innermost scope being visited. */
	protected current: S | null = null
	
	/** Current source file. */
	protected sourceFile: TS.SourceFile | null = null

	/** Scope node -> scope. */
	protected scopeMap: Map<TS.Node, S> = new Map()

	constructor(helper: Helper, ScopeConstructor: ScopeConstructor<S> = Scope as ScopeConstructor<S>) {
		this.Scope = ScopeConstructor
		this.helper = helper
		this.ts = helper.ts
	}

	/** Visit a source file and build scope tree. */
	visitSourceFile(sourceFile: TS.SourceFile) {
		this.initialize(sourceFile)

		const visitor = (node: TS.Node) => {
			this.toChild(node)
			this.ts.forEachChild(node, visitor)
			this.toParent(node)
		}

		visitor(sourceFile)
		this.complete()
	}

	/** Initialize before visiting a source file. */
	initialize(sourceFile: TS.SourceFile) {
		this.sourceFile = sourceFile
	}

	/** Before entering child nodes. */
	toChild(node: TS.Node) {
		let kind = this.ts.SyntaxKind
		
		switch (node.kind) {
			case kind.SourceFile:
			case kind.Block:
			case kind.ForStatement:
			case kind.ForOfStatement:
			case kind.ForInStatement:
			case kind.MethodDeclaration:
			case kind.MethodSignature:
			case kind.FunctionDeclaration:
			case kind.FunctionExpression:
			case kind.GetAccessor:
			case kind.Constructor:
			case kind.ArrowFunction:
				this.current = new this.Scope(node, this.current, this.helper)
				this.scopeMap.set(node, this.current!)
				break

			case kind.VariableDeclaration:
			case kind.Parameter:
			case kind.ImportSpecifier:
			case kind.ImportClause:
			case kind.NamespaceImport:
			case kind.ClassDeclaration:
				this.current!.visitNode(node)
				break
		}
	}

	/** Exit self and enter parent. */
	toParent(node: TS.Node) {
		if (node === this.current?.node) {
			this.current = this.current.parent as S | null
		}
	}

	/** Complete work that requires the whole source tree to be indexed. */
	complete() {}

	/** Get top most scope, the scope of source file. */
	getTopmost(): S {
		return this.scopeMap.get(this.sourceFile!)!
	}

	/** Find closest scope contains or equals node. */
	findClosest(fromRawNode: TS.Node): S {
		let node = fromRawNode
		let scope = this.scopeMap.get(node)

		while (!scope) {
			node = node.parent!
			scope = this.scopeMap.get(node)
		}

		return scope
	}
		
	/** Check at which scope the specified named variable or this declared. */
	findDeclared(node: TS.Identifier | TS.ThisExpression, fromScope: S = this.findClosest(node)): S | null {
		if (this.helper.isThis(node)) {
			return fromScope.findClosestThisScope() as S
		}
		else if (fromScope.hasLocalVariable(node.text)) {
			return fromScope
		}
		else if (fromScope.parent) {
			return this.findDeclared(node, fromScope.parent as S)
		}
		else {
			return null
		}
	}

	/** 
	 * Try get declaration by variable name.
	 * `fromRawNode` specifies where to query the variable from.
	 */
	getReferenceByName(name: string, fromRawNode: TS.Node): TS.Declaration | undefined {
		let scope = this.findClosest(fromRawNode)
		if (!scope) {
			return undefined
		}

		return scope.getVariableDeclaredOrReferenced(name)
	}	
}
