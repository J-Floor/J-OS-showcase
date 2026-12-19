//! The top-level functions of a TypeScript file as the CRAP gate needs them: name, owning class,
//! the line its ignore comment sits above, and whether JSX appears inside. Parsed with Oxc.

use oxc_allocator::Allocator;
use oxc_ast::ast::{
    BindingPattern, Class, ClassElement, Declaration, ExportDefaultDeclarationKind, Function,
    JSXElement, JSXFragment, MethodDefinitionKind, PropertyKey, Statement, VariableDeclaration,
};
use oxc_ast_visit::Visit;
use oxc_parser::Parser;
use oxc_span::{GetSpan, SourceType};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FunctionInfo {
    pub name: String,
    pub line: usize,
    pub has_jsx: bool,
    /// The class a method or constructor belongs to; `None` for a plain function.
    pub owner: Option<String>,
}

#[derive(Default)]
struct JsxFinder {
    found: bool,
}

impl<'a> Visit<'a> for JsxFinder {
    fn visit_jsx_element(&mut self, _element: &JSXElement<'a>) {
        self.found = true;
    }

    fn visit_jsx_fragment(&mut self, _fragment: &JSXFragment<'a>) {
        self.found = true;
    }
}

fn contains_jsx(visit: impl FnOnce(&mut JsxFinder)) -> bool {
    let mut finder = JsxFinder::default();
    visit(&mut finder);
    finder.found
}

/// The offset each line starts at: 0, then the offset just after each line break
/// (`\r\n`, `\r`, `\n`, U+2028, U+2029).
fn line_starts_of(text: &str) -> Vec<usize> {
    let bytes = text.as_bytes();
    let mut starts = vec![0];
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'\r' => {
                index += if bytes.get(index + 1) == Some(&b'\n') {
                    2
                } else {
                    1
                };
                starts.push(index);
            }
            b'\n' => {
                index += 1;
                starts.push(index);
            }
            0xE2 if bytes.get(index + 1) == Some(&0x80)
                && matches!(bytes.get(index + 2), Some(0xA8 | 0xA9)) =>
            {
                index += 3;
                starts.push(index);
            }
            _ => index += 1,
        }
    }
    starts
}

/// The 1-based line of an offset: how many line starts are at or before it.
fn line_at(starts: &[usize], offset: usize) -> usize {
    starts.partition_point(|start| *start <= offset)
}

fn method_name(kind: MethodDefinitionKind, key: &PropertyKey<'_>) -> Option<String> {
    if kind == MethodDefinitionKind::Constructor {
        return Some("constructor".to_string());
    }
    match (kind, key) {
        (MethodDefinitionKind::Method, PropertyKey::StaticIdentifier(name)) => {
            Some(name.name.to_string())
        }
        _ => None,
    }
}

fn class_methods(class: &Class<'_>, starts: &[usize]) -> Vec<FunctionInfo> {
    let Some(id) = &class.id else {
        return Vec::new();
    };
    class
        .body
        .body
        .iter()
        .filter_map(|member| {
            let ClassElement::MethodDefinition(method) = member else {
                return None;
            };
            let name = method_name(method.kind, &method.key)?;
            Some(FunctionInfo {
                name,
                line: line_at(starts, method.span.start as usize),
                has_jsx: contains_jsx(|finder| finder.visit_method_definition(method)),
                owner: Some(id.name.to_string()),
            })
        })
        .collect()
}

fn function_info(function: &Function<'_>, line: usize, has_jsx: bool) -> Vec<FunctionInfo> {
    function
        .id
        .iter()
        .map(|id| FunctionInfo {
            name: id.name.to_string(),
            line,
            has_jsx,
            owner: None,
        })
        .collect()
}

fn variable_infos(variables: &VariableDeclaration<'_>, line: usize) -> Vec<FunctionInfo> {
    variables
        .declarations
        .iter()
        .filter_map(|declarator| {
            let BindingPattern::BindingIdentifier(id) = &declarator.id else {
                return None;
            };
            let init = declarator.init.as_ref()?;
            Some(FunctionInfo {
                name: id.name.to_string(),
                line,
                has_jsx: contains_jsx(|finder| finder.visit_expression(init)),
                owner: None,
            })
        })
        .collect()
}

fn declaration_functions(
    declaration: &Declaration<'_>,
    line: usize,
    starts: &[usize],
) -> Vec<FunctionInfo> {
    match declaration {
        Declaration::FunctionDeclaration(function) => function_info(
            function,
            line,
            contains_jsx(|finder| finder.visit_declaration(declaration)),
        ),
        Declaration::VariableDeclaration(variables) => variable_infos(variables, line),
        Declaration::ClassDeclaration(class) => class_methods(class, starts),
        _ => Vec::new(),
    }
}

fn default_export_functions(
    declaration: &ExportDefaultDeclarationKind<'_>,
    line: usize,
    starts: &[usize],
) -> Vec<FunctionInfo> {
    match declaration {
        ExportDefaultDeclarationKind::FunctionDeclaration(function) => function_info(
            function,
            line,
            contains_jsx(|finder| finder.visit_export_default_declaration_kind(declaration)),
        ),
        ExportDefaultDeclarationKind::ClassDeclaration(class) => class_methods(class, starts),
        _ => Vec::new(),
    }
}

fn statement_functions(statement: &Statement<'_>, starts: &[usize]) -> Vec<FunctionInfo> {
    let line = line_at(starts, statement.span().start as usize);
    match statement {
        Statement::ExportDeclaration(export) => {
            declaration_functions(&export.declaration, line, starts)
        }
        Statement::ExportDefaultDeclaration(export) => {
            default_export_functions(&export.declaration, line, starts)
        }
        _ => statement
            .as_declaration()
            .map(|declaration| declaration_functions(declaration, line, starts))
            .unwrap_or_default(),
    }
}

/// The functions each top-level statement declares, in source order: a function, arrow consts,
/// or class methods. Parse errors do not stop the scan; Oxc recovers what it can.
pub fn functions_in(path: &str, text: &str) -> Vec<FunctionInfo> {
    let allocator = Allocator::default();
    let source_type = if path.ends_with(".tsx") {
        SourceType::tsx()
    } else {
        SourceType::ts()
    };
    let parsed = Parser::new(&allocator, text, source_type).parse();
    let starts = line_starts_of(text);
    parsed
        .program
        .body
        .iter()
        .flat_map(|statement| statement_functions(statement, &starts))
        .collect()
}
