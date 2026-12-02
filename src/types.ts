/** Package name that optionally supports version and release codename.
 *
 * NOTE: No validation is performed on the name, version, or architecture.
 * The actual APT commands will handle this and provide errors if validation fails.
 */
export interface PackageName {
  /** Required name. */
  name: string;
  /** Optional version of package. */
  version?: string;
  /** Optional architecture of the package (e.g. amd64, arm64). */
  arch?: string;

  /** Compares this package name with another package name to determine order. */
  compareTo(other: PackageName): number;

  /**
   * Serializes the package name, architecture, and version into an APT string representation.
   *
   * Format: `name[:arch][=version]`
   *
   * Example outputs:
   * - "curl" (only name)
   * - "curl:amd64" (name and architecture)
   * - "curl=8.5.0-2ubuntu10.6" (name and version)
   * - "curl:amd64=8.5.0-2ubuntu10.6" (name, architecture, and version)
   */
  serialize(): string;
}

/**
 * Normalized package state used across APT and APT-fast operations.
 */
export type PackageStatus = "installed" | "upgradeable" | "available";

/**
 * Custom ts-apt keys created while parsing APT command output not directly represented by the `apt-cache`
 * standard [InternetMessage] format.
 */
export const tsAptMetaKeys = {
  /**
   * Indicates whether for each package in `apt-get install <package...>` the action is for unpacking the
   * package or configuring it (i.e. Inst, Const).
   */
  installActions: "tsapt-install-actions",
  /**
   * Indicates the repositories from which a package is being installed as reported by
   * `apt-get install <package...>`.
   */
  installRepositories: "tsapt-install-repositories",
  /**
   * Indicates the new version available for an upgradeable package as reported by `apt list --upgradable`.
   */
  listUpgradeableNewVersion: "tsapt-listupgradeable-new-version",
  /**
   * Indicates the dependencies for a package that is being removed as reported by
   * `apt-get remove <package...>`.
   */
  removeDependencies: "tsapt-remove-dependencies",
  /** Indicates the description field for a package as listed by `apt search <keywords...>`. */
  searchDescription: "tsapt-search-description",
  /** Indicates the release codename field for a package as listed by `apt search <keywords...>`. */
  searchReleaseCodename: "tsapt-search-release-codename",
} as const;

/** Strong type for the keys used in package info metadata, corresponding to the custom [tsAptMetaKeys]. */
export type TsAptMetaKey = (typeof tsAptMetaKeys)[keyof typeof tsAptMetaKeys];

/**
 * Type alias for package info metadata that can accept a `[string, string]` or `[TsAptMetaKey, string]`
 * key-value pair.
 */
export type MetadataRecord = Partial<Record<TsAptMetaKey, string>> &
  Record<string, string>;

/**
 * Structured package metadata returned by manager operations.
 */
export interface PackageInfo {
  /** Package name as reported by the package manager. */
  name: PackageName;
  /** Current normalized package status. */
  status?: PackageStatus;
  /**
   * Operation specific metadata if available.
   *
   * Some are extracted from commands like `apt-cache show <package>` or `apt-get remove <package...>`, while
   * others are extracted from the command output itself with ts-apt's custom defined keys [TsAptMetaKeys].
   *
   * Example records:
   * - `{"Description": "command line tool for transferring data with URL syntax"}`
   * - `{"Architecture": "amd64", "Version": "8.5.0-2ubuntu10.6"}`
   * - `{"tsapt-install-repositories": "Ubuntu:20.04/focal [security], Ubuntu:20.04/focal-updates"}` with runtime key [TsAptMetaKeys.installRepositories]
   * - `{"tsapt-remove-dependencies": "wajig:amd64 xfsprogs:amd64 ufw:amd64 ubuntu-pro-client-l10n:amd64"}` with runtime key [TsAptMetaKeys.removeDependencies]
   * - `{"tsapt-install-actions": "Inst Conf"}` with runtime key [TsAptMetaKeys.installActions]
   * - `{"tsapt-install-actions": "Conf"}` with runtime key [TsAptMetaKeys.installActions]
   */
  metadata?: MetadataRecord;
}

/**
 * Process execution settings for command runner implementations.
 */
export interface CommandOptions {
  /** Maximum process runtime in milliseconds before timeout. */
  timeoutMs?: number;
  /** Additional KEY=VALUE environment variables applied to the process. */
  env?: string[];
  /**
   * Data written to the process's standard input, which is then closed.
   *
   * Use for input too large for arguments, e.g. `tar --files-from=-`.
   * When omitted, standard input is left open and unused.
   */
  input?: string | Buffer;
  /**
   * Level the command line and its output are logged at. Defaults to `"info"`.
   *
   * Use `"debug"` for queries whose output is only of interest when troubleshooting.
   * A failed command is logged at error level either way.
   */
  logLevel?: "info" | "debug";
}

/**
 * Captured command output returned by command runners.
 */
export interface CommandResult {
  /** Full command line executed. */
  cmdLine: string;
  /** Standard output text captured from the process. */
  stdout: string;
  /** Standard error text captured from the process. */
  stderr: string;
  /** Process exit code. */
  exitCode: number;
}

/**
 * Abstraction over command execution used by package managers.
 */
export interface CommandRunner {
  /**
   * Executes a command and resolves with process output.
   *
   * @param command Executable name.
   * @param args Command-line arguments.
   * @param options Process execution options.
   */
  run(
    command: string,
    args?: string[],
    options?: CommandOptions,
  ): Promise<CommandResult>;
}

/** A secondary link that follows an {@link Alternative} when that alternative is selected. */
export interface AlternativeSlave {
  /** Name of the slave within its alternatives group (e.g. `editor.1.gz`). */
  name: string;
  /** Path of the link `update-alternatives` manages (e.g. `/usr/share/man/man1/editor.1.gz`). */
  link: string;
  /** File the link points to when the owning alternative is selected. */
  path: string;
}

/**
 * One alternative registered with `update-alternatives`, as created by
 * `update-alternatives --install <link> <name> <path> <priority> [--slave <link> <name> <path>]...`.
 */
export interface Alternative {
  /** Name of the alternatives group (e.g. `editor`). Several alternatives share a group. */
  name: string;
  /** Generic link the group manages (e.g. `/usr/bin/editor`). */
  link: string;
  /** File this alternative points the link to (e.g. `/usr/bin/vim.tiny`). */
  path: string;
  /** Priority used to pick the best alternative when the group is in automatic mode. */
  priority: number;
  /** Slave links this alternative provides. Empty when it has none. */
  slaves: AlternativeSlave[];
}

/**
 * Package manager contract implemented by APT and APT-fast managers.
 */
export interface PackageManager {
  /**
   * Installs one or more packages via `<mutating-binary> install --fix-broken <package...>`.
   *
   * Example output (parsed):
   * ```text
   * Setting up curl:amd64 (8.5.0-2ubuntu10.6) ...
   * Setting up ca-certificates (20240203) ...
   * ```
   *
   * @param pkgs Package names. An empty list runs nothing and returns an empty list.
   * @param timeoutMs Command timeout in milliseconds, default is -1 for no timeout.
   * @returns List of installed packages.
   */
  install(
    pkgs: readonly PackageName[],
    timeoutMs?: number,
  ): Promise<PackageInfo[]>;

  /**
   * Removes one or more packages via `<mutating-binary> remove --fix-broken <package...>`.
   *
   * Example output (parsed):
   * ```text
   * Removing curl (8.5.0-2ubuntu10.6) ...
   * Removing libcurl4:amd64 (8.5.0-2ubuntu10.6) ...
   * ```
   *
   * @param pkgs Package names. An empty list runs nothing and returns an empty list (call `autoRemove` to
   *   remove orphaned packages on purpose).
   * @param autoremoveEnabled Whether to also remove orphaned dependencies. Defaults to true.
   * @param timeoutMs Command timeout in milliseconds, default is -1 for no timeout.
   * @returns List of removed packages.
   */
  remove(
    pkgs: readonly PackageName[],
    autoremoveEnabled?: boolean,
    timeoutMs?: number,
  ): Promise<PackageInfo[]>;

  /**
   * Searches package repositories via `apt search <keywords...>`.
   *
   * Example output (parsed):
   * ```text
   * curl/jammy-updates,jammy-security 8.5.0-2ubuntu10.6 amd64
   *   command line tool for transferring data with URL syntax
   * ```
   *
   * @param keywords Search terms.
   * @param namesOnly Whether to return only package names.
   */
  search(keywords: string[], namesOnly?: boolean): Promise<PackageInfo[]>;

  /**
   * Lists files installed by a package via `dpkg-query -L <package>`.
   *
   * Example output:
   * ```text
   * /.
   * /usr
   * /usr/bin/curl
   * /usr/share/doc/curl/changelog.Debian.gz
   * ```
   *
   * @param pkg Package name.
   * @returns List of installed file paths for the package.
   */
  listInstalledFiles(pkg: PackageName): Promise<string[]>;

  /**
   * Gets the system's native package architecture via `dpkg --print-architecture`.
   *
   * Packages installed for this architecture may omit it from their name,
   * while foreign-arch packages (e.g. `libc6:i386` on amd64) need it.
   *
   * Example output:
   * ```text
   * amd64
   * ```
   *
   * @returns Debian architecture name (e.g. amd64, arm64).
   */
  getNativeArchitecture(): Promise<string>;

  /**
   * Lists installed packages via `dpkg-query -W -f '${Package}:${Architecture}=${Version}\\n'`.
   *
   * Each line uses the same `name:arch=version` form as {@link PackageName.serialize}.
   *
   * Example output (parsed):
   * ```text
   * curl:amd64=8.5.0-2ubuntu10.6
   * libc6:amd64=2.39-0ubuntu8.4
   * ```
   *
   * @returns List of installed packages.
   */
  listInstalled(): Promise<PackageInfo[]>;

  /**
   * Lists upgradable packages via `apt list --upgradable`.
   *
   * Example output (parsed):
   * ```text
   * curl/jammy-updates,jammy-security 8.5.0-2ubuntu10.6 amd64 [upgradable from: 8.5.0-2ubuntu10.5]
   * ```
   *
   * @returns List of upgradable packages.
   */
  listUpgradable(): Promise<PackageInfo[]>;

  /**
   * Upgrades selected packages or all packages when no names are provided.
   *
   * Commands executed:
   * - Specific packages: `<mutating-binary> install <package...>`
   * - All packages: `<mutating-binary> upgrade`
   *
   * Example output (parsed):
   * ```text
   * Setting up openssl (3.0.13-0ubuntu3.5) ...
   * Setting up libc6:amd64 (2.39-0ubuntu8.4) ...
   * ```
   *
   * @param timeoutMs Command timeout in milliseconds, default is -1 for no timeout.
   * @param pkgs Optional package names.
   */
  upgrade(
    pkgs?: readonly PackageName[],
    timeoutMs?: number,
  ): Promise<PackageInfo[]>;

  /**
   * Upgrades all packages via `<mutating-binary> upgrade`.
   *
   * Example output (parsed):
   * ```text
   * Setting up openssl (3.0.13-0ubuntu3.5) ...
   * Setting up libc6:amd64 (2.39-0ubuntu8.4) ...
   * ```
   *
   * @param timeoutMs Command timeout in milliseconds, default is -1 for no timeout.
   * @returns List of upgraded packages.
   */
  upgradeAll(timeoutMs?: number): Promise<PackageInfo[]>;

  /**
   * Updates package index metadata via `<mutating-binary> update`.
   *
   * Example output (parsed):
   * ```text
   * 12 packages can be upgraded. Run 'apt list --upgradable' to see them.
   * ```
   *
   * @param timeoutMs Command timeout in milliseconds, default is -1 for no timeout.
   * @returns Number of packages that can be upgraded.
   */
  update(timeoutMs?: number): Promise<number>;

  /**
   * Retrieves package metadata via `apt-cache --quiet=1 --no-all-versions show <package...>`.
   *
   * Example output (parsed):
   * ```text
   * Package: curl
   * Version: 8.5.0-2ubuntu10.6
   * Architecture: amd64
   * Description: command line tool for transferring data with URL syntax
   * ```
   *
   * @param pkgs Package names.
   */
  getPackageInfo(pkgs: readonly PackageName[]): Promise<PackageInfo[]>;

  /**
   * Lists every alternative registered on the system via `update-alternatives --get-selections` followed by
   * `update-alternatives --query <name>` for each group.
   *
   * `dpkg-query -L` does not list the links `update-alternatives` creates, since a package's `postinst` makes
   * them. To find the alternatives a package created, keep the ones whose `path` is in
   * {@link PackageManager.listInstalledFiles} for that package.
   *
   * Example output (`update-alternatives --query editor`, parsed):
   * ```text
   * Name: editor
   * Link: /usr/bin/editor
   * Slaves:
   *  editor.1.gz /usr/share/man/man1/editor.1.gz
   * Status: auto
   *
   * Alternative: /usr/bin/vim.tiny
   * Priority: 15
   * Slaves:
   *  editor.1.gz /usr/share/man/man1/vim.1.gz
   * ```
   *
   * @returns One entry per registered alternative, in group then registration order.
   */
  listAlternatives(): Promise<Alternative[]>;

  /**
   * Registers alternatives via one `update-alternatives --install` per entry, running through `sudo -n` when
   * the process is not root.
   *
   * Registering an alternative that already exists refreshes it, so replaying is safe. A group in manual mode
   * keeps its selection.
   *
   * @param alternatives Alternatives to register, in the order given. An empty list runs nothing.
   * @throws CommandExecutionError When `update-alternatives` fails, e.g. the alternative's path is missing.
   */
  installAlternatives(alternatives: readonly Alternative[]): Promise<void>;

  /**
   * Cleans local apt cache data via `<mutating-binary> autoclean`.
   *
   * Example output:
   * ```text
   * Reading package lists... Done
   * Building dependency tree... Done
   * Del old downloaded archive files
   * ```
   *
   * @param timeoutMs Command timeout in milliseconds, default is -1 for no timeout.
   */
  autoClean(timeoutMs?: number): Promise<void>;

  /**
   * Removes orphaned dependencies via `<mutating-binary> autoremove`.
   *
   * Example output (parsed):
   * ```text
   * Removing libfoo1:amd64 (1.2.3-1ubuntu1) ...
   * Removing bar-data (0.9.0-2) ...
   * ```
   *
   * @param timeoutMs Command timeout in milliseconds, default is -1 for no timeout.
   * @returns List of removed packages.
   */
  autoRemove(timeoutMs?: number): Promise<PackageInfo[]>;
}
