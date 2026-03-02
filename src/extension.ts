'use strict';

import * as vscode from 'vscode';
import { MetadataView } from './metadataView';
import * as fs from 'fs';
import { FormPreviewer } from './formPreviewer';
import { DcsEditor } from './dcsEditor';
import { TreeItem } from './ConfigurationFormats/utils';
// Added imports for autogen-bsl features
import { initBslCursorFeatures } from './autogen-bsl/init';
import { CommitFileLogger } from './utils/commitFileLogger';
import { BookmarkManager } from './utils/bookmarkManager';
import {
	getFormOwnerFilePath, getConfigRootFromFormPath, getObjectFilePath, getConfigRoot,
	getModulePath, getFormModulePath, getConfigModulePath, getFormFilePath,
	type ConfigFormat,
} from './utils/formatPathResolver';

// Output channel для логов расширения
export const outputChannel = vscode.window.createOutputChannel('1C Metadata Viewer');

/** Общий StatusBarItem для прогресса (генерация кода, загрузка редакторов и т.п.) */
export const statusBarProgress = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 99);

/** Контекстный StatusBarItem: выбранный узел дерева или активная панель (СКД, макет, форма, предопределённые) */
export const contextStatusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 101);

export function activate(context: vscode.ExtensionContext) {
	try {
		outputChannel.appendLine('=== Расширение "1C Metadata Viewer" активировано ===');
		outputChannel.show(true); // Показываем панель Output автоматически

		context.subscriptions.push(statusBarProgress);
		context.subscriptions.push(contextStatusBar);

		// Optional extra features ported from bsl-cursor (code actions, diff peek, metadata scan, AST rename)
		initBslCursorFeatures(context);
	} catch (error) {
		outputChannel.appendLine(`Ошибка при инициализации расширения: ${error}`);
		vscode.window.showErrorMessage(`Ошибка активации расширения: ${error}`);
		throw error;
	}

	// Инициализация менеджера закладок
	const bookmarkManager = BookmarkManager.getInstance();
	context.subscriptions.push({ dispose: () => bookmarkManager.dispose() });

	// Кнопка/команда "Настройки" (по аналогии с PlatformTools)
	vscode.commands.registerCommand('metadataViewer.settings', () => {
		vscode.commands.executeCommand('workbench.action.openSettings', `@ext:${context.extension.id}`);
	});

	vscode.commands.registerCommand('metadataViewer.openAppModule', (node: TreeItem) => {
		const ct = node.configType as ConfigFormat;
		OpenFile(getConfigModulePath(node.path!, 'ManagedApplicationModule', ct));
	});
	vscode.commands.registerCommand('metadataViewer.openSessionModule', (node: TreeItem) => {
		const ct = node.configType as ConfigFormat;
		OpenFile(getConfigModulePath(node.path!, 'SessionModule', ct));
	});
	vscode.commands.registerCommand('metadataViewer.openExternalConnectionModule', (node: TreeItem) => {
		const ct = node.configType as ConfigFormat;
		OpenFile(getConfigModulePath(node.path!, 'ExternalConnectionModule', ct));
	});
	vscode.commands.registerCommand('metadataViewer.openObjectModule', (node: TreeItem) => {
		const ct = node.configType as ConfigFormat;
		OpenFile(getModulePath(node.path!, 'ObjectModule', ct));
	});
	vscode.commands.registerCommand('metadataViewer.openManagerModule', (node: TreeItem) => {
		const ct = node.configType as ConfigFormat;
		OpenFile(getModulePath(node.path!, 'ManagerModule', ct));
	});
	vscode.commands.registerCommand('metadataViewer.openForm', (node: TreeItem) => {
		const ct = node.configType as ConfigFormat;
		OpenFile(getFormModulePath(node.path!, ct));
	});
	vscode.commands.registerCommand('metadataViewer.previewForm', (node: TreeItem) => {
		if (!node.path) {
			vscode.window.showWarningMessage('Не удалось определить путь к форме');
			return;
		}

		const ct = node.configType as ConfigFormat;
		const filePath = getFormFilePath(node.path, ct);
		const rootFilePath = getFormOwnerFilePath(node.path, ct);
		const confPath = getConfigRootFromFormPath(node.path, ct);

		PreviewForm(confPath ?? '', rootFilePath, filePath, context.extensionUri, node.label);
	});

	/**
	 * Открыть «Редактор СКД» для отчёта (MainDataCompositionSchema).
	 * Поддерживает XML dump и EDT форматы.
	 */
	vscode.commands.registerCommand('metadataViewer.openDcsEditor', (node: TreeItem) => {
		if (!node.path) {
			vscode.window.showWarningMessage('Не удалось определить путь к отчёту');
			return;
		}

		// Ожидаем путь вида .../Reports/<ReportName>
		const isReport = node.path.includes('/Reports/');
		if (!isReport) {
			vscode.window.showInformationMessage('Редактор СКД: выберите отчет в дереве метаданных.');
			return;
		}

		const ct = node.configType as ConfigFormat;
		const reportFilePath = getObjectFilePath(node.path, ct);
		const sourceRoot = getConfigRoot(node.path, ct);

		if (!sourceRoot) {
			vscode.window.showWarningMessage('Редактор СКД: не удалось определить корень конфигурации');
			return;
		}

		const editor = new DcsEditor(sourceRoot, reportFilePath);
		editor.openEditor(context.extensionUri, node.label);
	});
	vscode.commands.registerCommand('metadataViewer.openModule', (node: TreeItem) => {
		const ct = node.configType as ConfigFormat;
		OpenFile(getModulePath(node.path!, 'Module', ct));
	});
	vscode.commands.registerCommand('metadataViewer.openCommandModule', (node: TreeItem) => {
		const ct = node.configType as ConfigFormat;
		OpenFile(getModulePath(node.path!, 'CommandModule', ct));
	});
	vscode.commands.registerCommand('metadataViewer.openRecordSetModule', (node: TreeItem) => {
		const ct = node.configType as ConfigFormat;
		OpenFile(getModulePath(node.path!, 'RecordSetModule', ct));
	});
	vscode.commands.registerCommand('metadataViewer.openValueManagerModule', (node: TreeItem) => {
		const ct = node.configType as ConfigFormat;
		OpenFile(getModulePath(node.path!, 'ValueManagerModule', ct));
	});
	vscode.commands.registerCommand('metadataViewer.openXml', (node: TreeItem) => {
		const ct = node.configType as ConfigFormat;
		let filePath: string;
		if (node.path?.includes('/Forms/') && ct === 'edt') {
			filePath = getFormFilePath(node.path!, ct);
		} else {
			filePath = getObjectFilePath(node.path!, ct, node.isConfiguration);
		}
		OpenFile(filePath);
	});


	// Metadata Editor (from v2)
	vscode.commands.registerCommand('metadataViewer.editMetadata', async (node: TreeItem) => {
		const { MetadataPanel } = await import('./panels/MetadataPanel');
		await MetadataPanel.createOrShowFromTreeItem(context.extensionUri, node);
	});

	// Команды для работы с закладками и форматированием BSL
	vscode.commands.registerCommand('metadataViewer.toggleBookmark', (args?: number | { lineNumber: number }) => {
		const editor = vscode.window.activeTextEditor;
		if (!editor || editor.document.languageId !== 'bsl') {
			return;
		}

		// Если команда вызвана из контекстного меню gutter, args будет содержать номер строки
		// Если вызвана через горячую клавишу, используем текущую строку курсора
		let targetLine: number;
		if (args !== undefined) {
			if (typeof args === 'number') {
				targetLine = args;
			} else if (typeof args === 'object' && 'lineNumber' in args) {
				targetLine = args.lineNumber;
			} else {
				targetLine = editor.selection.active.line;
			}
		} else {
			targetLine = editor.selection.active.line;
		}
		
		bookmarkManager.toggleBookmark(targetLine, editor.document);
	});

	vscode.commands.registerCommand('metadataViewer.nextBookmark', () => {
		const editor = vscode.window.activeTextEditor;
		if (!editor || editor.document.languageId !== 'bsl') {
			return;
		}

		const currentLine = editor.selection.active.line;
		const nextLine = bookmarkManager.getNextBookmark(editor.document, currentLine);
		
		if (nextLine !== null) {
			const position = new vscode.Position(nextLine, 0);
			editor.selection = new vscode.Selection(position, position);
			editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
		} else {
			vscode.window.showInformationMessage('Закладки не найдены');
		}
	});

	vscode.commands.registerCommand('metadataViewer.clearAllBookmarks', () => {
		const editor = vscode.window.activeTextEditor;
		if (!editor || editor.document.languageId !== 'bsl') {
			return;
		}

		bookmarkManager.clearAllBookmarks(editor.document);
		vscode.window.showInformationMessage('Все закладки удалены');
	});

	vscode.commands.registerCommand('metadataViewer.increaseIndent', () => {
		const editor = vscode.window.activeTextEditor;
		if (!editor || editor.document.languageId !== 'bsl') {
			return;
		}

		modifyIndent(editor, true);
	});

	vscode.commands.registerCommand('metadataViewer.decreaseIndent', () => {
		const editor = vscode.window.activeTextEditor;
		if (!editor || editor.document.languageId !== 'bsl') {
			return;
		}

		modifyIndent(editor, false);
	});

	try {
		new MetadataView(context);
		outputChannel.appendLine('MetadataView успешно создан');
	} catch (error) {
		outputChannel.appendLine(`Ошибка при создании MetadataView: ${error}`);
		vscode.window.showErrorMessage(`Ошибка создания MetadataView: ${error}`);
		throw error;
	}
	
	// Отслеживание сохранения BSL файлов
	context.subscriptions.push(
		vscode.workspace.onDidSaveTextDocument((document) => {
			// Проверяем, что это BSL файл
			if (document.languageId === 'bsl' || document.fileName.endsWith('.bsl')) {
				const config = vscode.workspace.getConfiguration();
				const debugMode = config.get<boolean>('metadataViewer.debugMode', false);
				
				if (debugMode) {
					outputChannel.appendLine(`[BSL Save] Файл сохранен: ${document.fileName}`);
				}
				
				// Логируем сохраненный файл в Commit.txt
				CommitFileLogger.getInstance().logChangedFile(document.fileName);
			}
		})
	);
}

/**
 * Функция деактивации расширения
 * Вызывается при закрытии IDE Cursor или отключении расширения
 */
export function deactivate() {
	try {
		outputChannel.appendLine('=== Расширение "1C Metadata Viewer" деактивировано ===');
		
		// Очищаем содержимое файла Commit.txt при закрытии IDE
		CommitFileLogger.getInstance().clearCommitFile();
		
		outputChannel.appendLine('Commit.txt очищен');
	} catch (error) {
		outputChannel.appendLine(`Ошибка при деактивации расширения: ${error}`);
	}
}

function OpenFile(filePath: string) {
	const openPath = vscode.Uri.file(filePath);
	if (fs.existsSync(filePath)) {
		vscode.workspace.openTextDocument(openPath).then(doc => {
			vscode.window.showTextDocument(doc);
		});
	} else {
		vscode.window
			.showInformationMessage(`File ${filePath} does not exist. Create?`, 'Yes', 'No')
			.then(answer => {
				if (answer === 'Yes') {
					// TODO: Кроме собственно создания файла наверное надо что-то писать в XML? Наверняка нужно...
					vscode.workspace.fs.writeFile(openPath, new Uint8Array).then(_ => {
						vscode.window.showInformationMessage(`File ${filePath} is creted!`);
						vscode.workspace.openTextDocument(openPath).then(doc => {
							vscode.window.showTextDocument(doc);
						});
					});
				}
			});	
	}
}

function PreviewForm(confPath: string,
	rootFilePath: string,
	filePath: string,
	extensionUri: vscode.Uri,
	nodeDescription?: string | vscode.TreeItemLabel
) {
	const previewer = new FormPreviewer(confPath, rootFilePath, filePath);
	previewer.openPreview(extensionUri, nodeDescription);
}

/**
 * Изменение отступа для выделенных строк
 */
function modifyIndent(editor: vscode.TextEditor, increase: boolean): void {
	const document = editor.document;
	const selection = editor.selection;
	
	// Определяем диапазон строк для обработки
	let startLine: number;
	let endLine: number;
	
	if (selection.isEmpty) {
		// Если нет выделения, обрабатываем текущую строку
		startLine = selection.active.line;
		endLine = selection.active.line;
	} else {
		startLine = selection.start.line;
		endLine = selection.end.line;
	}

	// Получаем строки для модификации
	const lines: { line: number; text: string }[] = [];
	for (let i = startLine; i <= endLine; i++) {
		const line = document.lineAt(i);
		lines.push({ line: i, text: line.text });
	}

	// Модифицируем отступы
	editor.edit(editBuilder => {
		for (const { line, text } of lines) {
			if (text.trim().length === 0) {
				continue; // Пропускаем пустые строки
			}

			const lineRange = document.lineAt(line).range;
			
			if (increase) {
				// Добавляем табуляцию в начало
				editBuilder.insert(new vscode.Position(line, 0), '\t');
			} else {
				// Удаляем табуляцию или пробелы из начала
				const match = text.match(/^(\s*)/);
				if (match && match[1].length > 0) {
					const indent = match[1];
					// Удаляем один символ табуляции или до 4 пробелов
					let toRemove = 1;
					if (indent.startsWith('\t')) {
						toRemove = 1;
					} else if (indent.length >= 4) {
						toRemove = 4;
					} else {
						toRemove = indent.length;
					}
					
					const removeRange = new vscode.Range(
						new vscode.Position(line, 0),
						new vscode.Position(line, toRemove)
					);
					editBuilder.delete(removeRange);
				}
			}
		}
	});
}
