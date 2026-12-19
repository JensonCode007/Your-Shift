import ts from 'typescript';
import { PolicyError } from './inspect.js';
import { regressionPath } from './lab.js';

export interface TestIdentity { name: string; testLine: number; assertionLine: number }

function requireShape(condition: unknown): asserts condition {
  if (!condition) throw new PolicyError('Unsupported JavaScript test shape');
}

function imports(statements: readonly ts.Statement[]) {
  const allowed = new Map([
    ['node:test', 'test'], ['node:assert/strict', 'assert'], ['../src/discount.js', '{qualifiesForDiscount}'],
  ]);
  for (const statement of statements) {
    requireShape(ts.isImportDeclaration(statement) && !statement.modifiers && !statement.attributes &&
      ts.isStringLiteral(statement.moduleSpecifier) && statement.importClause && !statement.importClause.isTypeOnly);
    const path = statement.moduleSpecifier.text;
    const binding = statement.importClause.getText().replace(/\s/g, '');
    requireShape(allowed.get(path) === binding || (path === 'node:test' && allowed.has(path) && binding === '{test}'));
    allowed.delete(path);
  }
  requireShape(!allowed.size);
}

function call(node: ts.Node, callee: string, count: number): ts.CallExpression {
  requireShape(ts.isCallExpression(node) && !node.typeArguments && !node.questionDotToken &&
    node.expression.getText() === callee && node.arguments.length === count);
  return node;
}

function bodyExpression(callback: ts.Node) {
  requireShape(ts.isArrowFunction(callback) && !callback.modifiers && !callback.typeParameters &&
    !callback.parameters.length && !callback.type);
  if (!ts.isBlock(callback.body)) return callback.body;
  const [only] = callback.body.statements;
  requireShape(callback.body.statements.length === 1 && ts.isExpressionStatement(only));
  return only.expression;
}

// Parse as data only. Every executable node belongs to the closed grammar below;
// no generated text is imported, evaluated or passed through a host test runner.
export function testIdentity(content: string, input: 1000 | 1200 = 1000): TestIdentity {
  requireShape(typeof content === 'string' && content.length > 0 && Buffer.byteLength(content) <= 32768 &&
    !/[^\t\r\n -~]|\/\/|\/\*|\\|#!/.test(content));
  const file = ts.createSourceFile(regressionPath, content, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
  requireShape(file.statements.length === 4);
  imports(file.statements.slice(0, 3));
  const last = file.statements[3];
  requireShape(ts.isExpressionStatement(last));
  const test = call(last.expression, 'test', 2);
  const [title, callback] = test.arguments;
  requireShape(ts.isStringLiteral(title) && /^[a-zA-Z0-9][a-zA-Z0-9 ,.:()=<>-]{1,99}$/.test(title.text));
  requireShape(!/[a-zA-Z0-9]{24}|password|secret|token|credential|api[ -]?key/i.test(title.text));
  const assertion = call(bodyExpression(callback), 'assert.strictEqual', 2);
  const [actual, expected] = assertion.arguments;
  const [subtotal] = call(actual, 'qualifiesForDiscount', 1).arguments;
  requireShape(ts.isNumericLiteral(subtotal) && subtotal.getText() === String(input) && expected.kind === ts.SyntaxKind.TrueKeyword);
  // Refuse parser recovery and TypeScript-only syntax. Never use the transpiled output.
  const checked = ts.transpileModule(content, { fileName: regressionPath, reportDiagnostics: true,
    compilerOptions: { allowJs: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
  requireShape(!checked.diagnostics?.length);
  const line = (node: ts.Node) => file.getLineAndCharacterOfPosition(node.getStart()).line + 1;
  return { name: title.text, testLine: line(test), assertionLine: line(assertion) };
}
