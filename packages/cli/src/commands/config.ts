import chalk from 'chalk';
import inquirer from 'inquirer';
import { getConfigPath, listProviderModels, loadConfig, saveConfig } from '@conventionalize/core';

export async function handleConfigCommand(options: any): Promise<void> {
  const currentConfig = loadConfig();

  if (options.list) {
    console.log(chalk.cyan('\nConfiguration') + ` (${getConfigPath()}):\n`);
    console.log(JSON.stringify(currentConfig, null, 2));
    return;
  }

  console.log(chalk.cyan('\nConfigure Conventionalize Settings\n'));

  const initialAnswers = await inquirer.prompt([
    {
      type: 'list',
      name: 'provider',
      message: 'Select Commit Generation Provider:',
      default: ['claude', 'openai', 'gemini'].includes(currentConfig.provider)
        ? currentConfig.provider
        : 'heuristic',
      choices: [
        { name: 'Heuristic Rule Engine (Fast, local, offline)', value: 'heuristic' },
        { name: 'Claude (Anthropic API)', value: 'claude' },
        { name: 'ChatGPT (OpenAI API)', value: 'openai' },
        { name: 'Gemini (Google AI API)', value: 'gemini' },
      ],
    },
    {
      type: 'input',
      name: 'apiKey',
      message: (ans: any) =>
        `Enter ${ans.provider === 'claude' ? 'Claude' : ans.provider === 'openai' ? 'ChatGPT (OpenAI)' : 'Gemini'} API Key:`,
      default: (ans: any) =>
        currentConfig.apiKeys?.[ans.provider as 'claude' | 'openai' | 'gemini'] ||
        (currentConfig.provider === ans.provider ? currentConfig.apiKey || '' : ''),
      when: (ans: any) => ans.provider !== 'heuristic',
    },
  ]);

  let selectedModel: string | undefined =
    initialAnswers.provider === currentConfig.provider ? currentConfig.model : '';
  if (initialAnswers.provider !== 'heuristic') {
    console.log(chalk.gray('Fetching currently available models for your key...'));
    const discovered = await listProviderModels(initialAnswers.provider, initialAnswers.apiKey);
    if (discovered.error) {
      console.log(chalk.yellow(`Warning: ${discovered.error}. Showing default models.`));
    }

    const modelChoices = [
      ...discovered.models.map((m) => ({
        name: m.description ? `${m.label} — ${m.description}` : m.label,
        value: m.id,
      })),
      { name: 'Enter custom model ID...', value: '__custom__' },
    ];
    const defaultModel = selectedModel || discovered.models[0]?.id || '';

    const modelAnswer = await inquirer.prompt([
      {
        type: 'list',
        name: 'model',
        message: 'Select Model:',
        default: modelChoices.some((c) => c.value === defaultModel) ? defaultModel : '__custom__',
        choices: modelChoices,
      },
      {
        type: 'input',
        name: 'customModel',
        message: 'Enter model ID:',
        default: selectedModel || '',
        when: (ans: any) => ans.model === '__custom__',
      },
    ]);
    selectedModel = (modelAnswer.model === '__custom__' ? modelAnswer.customModel : modelAnswer.model)?.trim();
  }

  const trailingAnswers = await inquirer.prompt([
    {
      type: 'input',
      name: 'defaultScope',
      message: 'Default Commit Scope (optional, e.g. "cli" or "core"):',
      default: currentConfig.defaultScope || '',
    },
    {
      type: 'input',
      name: 'ticketPrefix',
      message: 'Ticket Prefix (optional, e.g. "PROJ-123"):',
      default: currentConfig.ticketPrefix || '',
    },
    {
      type: 'confirm',
      name: 'autoCopy',
      message: 'Automatically copy commit message to clipboard on generate?',
      default: currentConfig.autoCopy,
    },
  ]);

  const cleanKey = initialAnswers.apiKey?.trim() || undefined;
  const updatedApiKeys = { ...(currentConfig.apiKeys || {}) };
  if (initialAnswers.provider !== 'heuristic' && cleanKey) {
    updatedApiKeys[initialAnswers.provider as 'claude' | 'openai' | 'gemini'] = cleanKey;
  }

  saveConfig({
    provider: initialAnswers.provider,
    apiKey: cleanKey ?? currentConfig.apiKey,
    apiKeys: updatedApiKeys,
    model: initialAnswers.provider === 'heuristic' ? currentConfig.model : selectedModel || '',
    defaultScope: trailingAnswers.defaultScope || undefined,
    ticketPrefix: trailingAnswers.ticketPrefix || undefined,
    autoCopy: trailingAnswers.autoCopy,
  });

  console.log(chalk.green('\nConfiguration updated successfully.'));
}
