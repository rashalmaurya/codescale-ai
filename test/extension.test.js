const assert = require('assert');
const vscode = require('vscode');

suite('CodeScale AI Extension Tests', () => {
    test('Extension activates and registers all contributed commands', async () => {
        const extension = vscode.extensions.getExtension(
            'codescaleai.codescale-ai'
        );

        assert.ok(extension, 'CodeScale AI extension was not found');

        await extension.activate();

        assert.strictEqual(
            extension.isActive,
            true,
            'CodeScale AI did not activate'
        );

        const declaredCommands =
            extension.packageJSON.contributes.commands.map(
                command => command.command
            );

        const registeredCommands =
            await vscode.commands.getCommands(true);

        const missingCommands = declaredCommands.filter(
            command => !registeredCommands.includes(command)
        );

        assert.deepStrictEqual(
            missingCommands,
            [],
            `Commands not registered: ${missingCommands.join(', ')}`
        );
    });
});
