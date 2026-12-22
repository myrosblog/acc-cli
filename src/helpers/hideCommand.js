/**
 * Derives a hidden command from its parent: absent from the help and README, still callable.
 * `aliases` move to `hiddenAliases`, because oclif would list them.
 *
 * @param {Function} ParentCommand - oclif command class to hide (typically from a plugin)
 * @returns {Function} Hidden subclass of ParentCommand
 */
export function hideCommand(ParentCommand) {
  return class HiddenCommand extends ParentCommand {
    static hidden = true;
    static aliases = [];
    static hiddenAliases = [
      ...(ParentCommand.aliases ?? []),
      ...(ParentCommand.hiddenAliases ?? []),
    ];
  };
}
