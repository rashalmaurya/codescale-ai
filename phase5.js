const path = require('path');

function registerPhase5Commands({
    vscode,
    context,
    output,
    runPhase2,
    errorText,
    getPythonTarget,
    recordHistory,
    fileName
}) {
    const repoDiagnostics =
        vscode.languages.createDiagnosticCollection('codescale-ai-repo');
    const hygieneDiagnostics =
        vscode.languages.createDiagnosticCollection('codescale-ai-hygiene');

    context.subscriptions.push(repoDiagnostics, hygieneDiagnostics);

    context.subscriptions.push(
        vscode.workspace.onDidCloseTextDocument(document => {
            hygieneDiagnostics.delete(document.uri);
        })
    );

    function fail(error) {
        output.appendLine(errorText(error));
        output.show(true);
        vscode.window.showErrorMessage('CodeScale AI: ' + errorText(error));
    }

    function withProgress(title, task) {
        return vscode.window.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                title,
                cancellable: false
            },
            task
        );
    }

    function severityOf(name) {
        const value = String(name).toLowerCase();

        if (value === 'high') return vscode.DiagnosticSeverity.Error;
        if (value === 'medium') return vscode.DiagnosticSeverity.Warning;

        return vscode.DiagnosticSeverity.Information;
    }

    function clip(text, length) {
        const value = String(text);

        return value.length > length ? value.slice(0, length - 3) + '...' : value;
    }

    function makeDiagnostic(item) {
        const line = Math.max(0, Number(item.line || 1) - 1);
        const endLine = Math.max(line, Number(item.end_line || item.line || 1) - 1);

        const diagnostic = new vscode.Diagnostic(
            new vscode.Range(line, 0, endLine, Number.MAX_SAFE_INTEGER),
            `${item.category}: ${item.message}\nSuggestion: ${item.suggestion}`,
            severityOf(item.severity)
        );

        diagnostic.source = 'CodeScale AI';
        diagnostic.code = item.category;

        return diagnostic;
    }

    // -------------------------------------------------------------
    // Feature 13: CSV cleaner
    // -------------------------------------------------------------

    function formatClean(result, name) {
        const lines = [
            `CSV cleaning report: ${name}`,
            `Rows: ${result.rows_in} in, ${result.rows_out} out`,
            `  Duplicate rows removed: ${result.duplicates_removed}`,
            `  Empty rows removed: ${result.empty_rows_removed}`,
            `  Rows removed for missing values: ${result.rows_dropped_missing}`,
            `  Cells with extra spaces trimmed: ${result.cells_trimmed}`,
            `  Rows with a different number of columns: ${result.ragged_rows}`,
            '',
            'Missing values by column (after removing duplicates):'
        ];

        const missing = Object.entries(result.missing_by_column).filter(
            ([, count]) => count > 0
        );

        if (!missing.length) {
            lines.push('  None');
        }

        for (const [column, count] of missing) {
            lines.push(`  ${column}: ${count}`);
        }

        lines.push('', 'Preview after cleaning:');

        for (const row of result.preview) {
            lines.push('  ' + row.join(' | '));
        }

        lines.push('', result.limitation);

        return lines.join('\n');
    }

    context.subscriptions.push(
        vscode.commands.registerCommand('codescale-ai.cleanCsv', async () => {
            try {
                const active = vscode.window.activeTextEditor?.document.uri;

                let csvUri =
                    active?.scheme === 'file' &&
                    active.fsPath.toLowerCase().endsWith('.csv')
                        ? active
                        : null;

                if (!csvUri) {
                    const picked = await vscode.window.showOpenDialog({
                        title: 'Choose the CSV file to clean',
                        canSelectMany: false,
                        openLabel: 'Clean this CSV',
                        filters: { 'CSV files': ['csv'] }
                    });

                    if (!picked?.[0]) return;

                    csvUri = picked[0];
                }

                const open = vscode.workspace.textDocuments.find(
                    document => document.uri.toString() === csvUri.toString()
                );

                if (open?.isDirty && !(await open.save())) {
                    throw new Error('Save the CSV file before cleaning it.');
                }

                const mode = await vscode.window.showQuickPick(
                    [
                        {
                            label: 'Keep rows with missing values',
                            description: 'Only trim spaces, remove empty rows and duplicates',
                            dropMissing: false
                        },
                        {
                            label: 'Also remove rows with missing values',
                            description: 'Drops any row that has an empty cell',
                            dropMissing: true
                        }
                    ],
                    { title: 'How should missing values be handled?' }
                );

                if (!mode) return;

                const preview = await runPhase2({
                    operation: 'clean_csv',
                    file: csvUri.fsPath,
                    drop_missing: mode.dropMissing,
                    write: false
                });

                output.appendLine('='.repeat(60));
                output.appendLine(formatClean(preview, fileName(csvUri)));
                output.appendLine('');
                output.show(true);

                const answer = await vscode.window.showInformationMessage(
                    `Cleaning would change ${preview.rows_in} rows into ${preview.rows_out}. Save the cleaned data as a NEW file? Your original is not changed.`,
                    'Save Cleaned Copy',
                    'No Thanks'
                );

                let summary = `${preview.rows_in} -> ${preview.rows_out} rows (preview only)`;

                if (answer === 'Save Cleaned Copy') {
                    const saved = await runPhase2({
                        operation: 'clean_csv',
                        file: csvUri.fsPath,
                        drop_missing: mode.dropMissing,
                        write: true
                    });

                    summary = `${saved.rows_in} -> ${saved.rows_out} rows, saved ${path.basename(saved.output_file)}`;

                    const document = await vscode.workspace.openTextDocument(
                        vscode.Uri.file(saved.output_file)
                    );

                    await vscode.window.showTextDocument(
                        document,
                        vscode.ViewColumn.Beside
                    );
                }

                recordHistory(vscode, {
                    type: 'clean_csv',
                    file: fileName(csvUri),
                    summary,
                    evidence: 'rule_based'
                });
            } catch (error) {
                fail(error);
            }
        })
    );

    // -------------------------------------------------------------
    // Feature 15: repository-wide analysis
    // -------------------------------------------------------------

    function formatRepo(result) {
        const lines = [
            `Repository analysis: ${result.root}`,
            `Files scanned: ${result.files_scanned}   Functions: ${result.functions_analyzed}   Findings: ${result.total_findings}`
        ];

        const severities = Object.entries(result.by_severity)
            .map(([name, count]) => `${name} ${count}`)
            .join(', ');

        lines.push(`By severity: ${severities || 'none'}`);

        const categories = Object.entries(result.by_category)
            .slice(0, 6)
            .map(([name, count]) => `${name} ${count}`)
            .join(', ');

        lines.push(`Most common: ${categories || 'none'}`);

        if (result.worst_files.length) {
            lines.push('', 'Files with the most findings:');

            result.worst_files.forEach((item, index) => {
                lines.push(`  ${index + 1}. ${item.file} (${item.findings})`);
            });
        }

        lines.push('', 'Top findings (most serious first):');

        for (const item of result.findings.slice(0, 40)) {
            lines.push(
                `  [${String(item.severity).toUpperCase()}] ${item.file}:${item.line} ${item.function}() - ${item.category}: ${clip(item.message, 110)}`
            );
        }

        if (result.total_findings > 40) {
            lines.push(
                `  ... and ${result.total_findings - 40} more. All findings are marked in the Problems panel.`
            );
        }

        if (result.file_limit_reached) {
            lines.push('', 'File limit reached: only the first files were scanned.');
        }

        for (const item of result.files_skipped) {
            lines.push(`  Skipped ${item.file}: ${item.reason}`);
        }

        lines.push('', result.limitation);

        return lines.join('\n');
    }

    context.subscriptions.push(
        vscode.commands.registerCommand('codescale-ai.analyzeRepository', async () => {
            try {
                const options = [];
                const folder = vscode.workspace.workspaceFolders?.[0];

                if (folder) {
                    options.push({
                        label: 'Whole workspace folder',
                        description: folder.name,
                        target: folder.uri.fsPath
                    });
                }

                options.push({
                    label: 'Choose another folder...',
                    description: 'Pick it in a dialog',
                    choose: true
                });

                const picked = await vscode.window.showQuickPick(options, {
                    title: 'Which folder should CodeScale AI analyze?'
                });

                if (!picked) return;

                let target = picked.target;

                if (picked.choose) {
                    const chosen = await vscode.window.showOpenDialog({
                        title: 'Choose the project folder to analyze',
                        canSelectFiles: false,
                        canSelectFolders: true,
                        canSelectMany: false,
                        openLabel: 'Analyze this folder'
                    });

                    if (!chosen?.[0]) return;

                    target = chosen[0].fsPath;
                }

                await vscode.workspace.saveAll(false);

                const result = await withProgress(
                    'CodeScale AI is analyzing every Python file...',
                    () => runPhase2({
                        operation: 'analyze_repo',
                        path: target,
                        ui_timeout_ms: 120000
                    })
                );

                repoDiagnostics.clear();

                const byFile = new Map();

                for (const item of result.findings) {
                    const list = byFile.get(item.path) || [];

                    list.push(item);
                    byFile.set(item.path, list);
                }

                for (const [filePath, list] of byFile) {
                    repoDiagnostics.set(
                        vscode.Uri.file(filePath),
                        list.map(makeDiagnostic)
                    );
                }

                output.appendLine('='.repeat(60));
                output.appendLine(formatRepo(result));
                output.appendLine('');
                output.show(true);

                recordHistory(vscode, {
                    type: 'analyze_repo',
                    file: path.basename(target),
                    summary: `${result.files_scanned} files, ${result.total_findings} finding(s)`,
                    evidence: 'static'
                });

                vscode.window.showInformationMessage(
                    `Analyzed ${result.files_scanned} files: ${result.total_findings} finding(s).`
                );
            } catch (error) {
                fail(error);
            }
        })
    );

    // -------------------------------------------------------------
    // Code hygiene check for the current file
    // -------------------------------------------------------------

    context.subscriptions.push(
        vscode.commands.registerCommand('codescale-ai.checkHygiene', async () => {
            try {
                const uri = await getPythonTarget();

                const result = await runPhase2({
                    operation: 'check_hygiene',
                    file: uri.fsPath
                });

                hygieneDiagnostics.set(
                    uri,
                    result.findings.map(makeDiagnostic)
                );

                output.appendLine('='.repeat(60));
                output.appendLine(`Code hygiene check of ${fileName(uri)}: ${result.count} item(s)`);

                for (const item of result.findings) {
                    output.appendLine(
                        `  line ${item.line} ${item.function}() - ${item.category}: ${item.message}`
                    );
                }

                output.appendLine(result.limitation);
                output.appendLine('');
                output.show(true);

                recordHistory(vscode, {
                    type: 'check_hygiene',
                    file: fileName(uri),
                    summary: `${result.count} item(s)`,
                    evidence: 'static'
                });

                vscode.window.showInformationMessage(
                    result.count
                        ? `Found ${result.count} hygiene item(s). They are marked in the editor.`
                        : 'No hygiene problems found.'
                );
            } catch (error) {
                fail(error);
            }
        })
    );
}

module.exports = { registerPhase5Commands };