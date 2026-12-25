# Benchline

Benchline is a local Electron app for comparing executable commands that do the same job. A **task** holds the shared input and benchmark settings. Each **process** defines one implementation, its arguments, and how to read the result.

![Benchline comparing four sorting algorithms, with the first iteration’s arguments and an Edit button on each process row](docs/workspace.png)

## Install Benchline

Download the installer for your system from the [latest Stable release](https://github.com/AlexisSliwak/benchline/releases/latest). All three installers target x64. Close Benchline first if it is already running.

| System | Download | Install and launch |
| --- | --- | --- |
| Windows | `-windows-x64-setup.exe` | Run setup, then open **Benchline** in Start. Setup installs for your account and offers a desktop shortcut. |
| Debian or Ubuntu | `-linux-x64.deb` | Open the package in your software installer or run `sudo apt install ./Benchline-0.1.2-linux-x64.deb`. |
| Fedora | `-linux-x64.rpm` | Open the package in Software or run `sudo dnf install ./Benchline-0.1.2-linux-x64.rpm`. |

For the Linux commands, use the directory and filename of your download. Open **Benchline** in your application menu or run `benchline` as your usual user. Windows lists Benchline in **Settings → Apps → Installed apps**. On Linux, remove the `benchline` package with your package manager. Removal leaves your local workspace intact.

The installers have no publisher signature. Check your download against the release’s `SHA256SUMS.txt` file. Benchline downloads and verifies the signed `.blupdate` files itself.

## Run a benchmark

1. Open **Sorting algorithms**. The first chart is a labeled example recorded on a reference machine. The example commands run locally using the bundled runtime.
2. Select processes for the next run. Open **Configure** to adjust iterations, warmups, timeout, delay, execution order, and output retention. **Run plan** totals the executions across your selection, including warmups.
3. Choose how to run the selection.
   - **Run once** immediately executes each command with its real input and checks, using the first value of each cycling variable and no warmups. Commands and validators can change files. Choose **Stop** to cancel, or **Back to task** to dismiss the temporary results. Benchline keeps no output copies and leaves task settings, history and the last benchmark unchanged.
   - **Run benchmark** starts the full run. Failed checks appear immediately and the next scheduled execution continues. **Stop benchmark** preserves completed samples.
4. Open the timing summary, a chart point, or a process to inspect its samples. Select a bar or use the arrow keys to step through the command preview, output, and checks for each execution. Stripes mark warmups and red marks failures.
5. Open **Run history** to review a report. To compare two runs of the same task, check the baseline first, then the second run, and choose **Compare selected**. **Run again** uses the saved configuration. Executables and external input files are read again from disk.

Hover over a legend entry or focus it with the keyboard to highlight its series. Select it to toggle visibility. The table checkboxes only change the next run. If you edit a process or shared settings, affected rows show **Changed** and hide the old measurements. Renaming counts only where a command, path or expanded check uses `{{task}}` or `{{process}}`. Output preview settings don't affect measurements. Choose **Saved samples** to inspect the original command and its results. The chart and rankings still show the saved run.

Point at the chart, or focus it and use the left and right arrow keys, to read every process at one iteration. When the readings don’t fit, use the up and down arrow keys, or hold Shift and scroll over the chart, to see the rest. In full screen, scrolling alone is enough. Press Enter to inspect the top process shown, or Escape to close.

## Bring your own commands

Choose **Add process → Setup** or **Edit** and name the process. Use **Paste command** for one line such as `{{node}} -p "1 + 2"`. If you pasted into **Executable**, choose **Review as command**. Check the rows before choosing **Use command** or **Replace command**. Single or double quotes group spaces, `""` passes an empty argument, and `\"` inserts a double quote outside single quotes. Ordinary Windows paths keep their backslashes. Benchline expands its own variables without a shell, so `$HOME` stays literal. Leave out pipes and redirects. Paste accepts right-to-left text but rejects invisible direction controls, even inside quotes. For direct entry, type a program on PATH or browse for it. Each field accepts spaces without quotes. For scripts, choose the interpreter and use **Add file path** for the script. Lists of more than 64 arguments appear one per line in the review and open in **Edit as lines** unless a value contains a line break. Choose **Edit rows** to move or remove single arguments.

The process table shows the command for the first measured iteration. In **Edit**, use the arrows in **Command preview** to see how values change. **Show paths** reveals the bundled runtime and examples folder on this computer. Temporary paths get descriptive labels until the program runs. The preview shortens long values. Editing, previewing and saving never start the program. Choose **Run benchmark** when you’re ready.

### Choose how input reaches the program

Each task can hold up to 100 processes, including unselected ones. At the limit, edit an existing process or delete one before adding or duplicating another.

| What the program expects | What to choose in Setup |
| --- | --- |
| The same text or file contents as the other processes | Leave **Standard input** on **Task input**. Use **Set task input** or **Edit task input** to change the shared value. |
| A shared file’s path as an argument | Under **Task input**, choose **Pass path as argument**. Benchline adds one argument and turns off stdin. |
| Shared text as a single argument or a temporary file | Choose **Pass text as argument** or **Pass as file path**. Both turn off stdin. |
| Different text or file contents for this process only | Choose **Text** or **File** under **Standard input**. |
| A process-specific file path | Choose **Add file path** under **Arguments**. Set **Standard input** to **Off** if the program only needs the path. |
| No standard input, even when the task changes | Choose **Off**. Existing arguments stay in place. |

You can also set shared input in **Configure → Input & variables**. When you edit shared input or variables from the process editor, those changes save with the process. **Revert** resets the shared changes and keeps the process edits. If you change every field of a saved task or process back to its saved value, Benchline removes the recovery copy and **Cancel** closes without asking. After saving, **Undo task edit** reverses the whole edit.

### Choose the result

Choose what counts as the **Process result**. Select **Stdout** for normal printed output, **Stderr** for the error stream, **File** for a file the program writes, or **Exit code** for its numeric status. Checks and metrics can read that result or target a specific stream. Benchline checks allowed exit codes separately.

For example, to run `./encoder --quality 85 image.png -o result.bin` with a fresh output each time, set the task working directory to the folder containing the program and image.

1. In **Setup**, enter `./encoder` as the executable. Add `--quality` and `85` as separate arguments.
2. Choose **Set task input → File**, pick `image.png`, then choose **Done → Pass path as argument**.
3. Under **Process result**, choose **File → New file each execution → Add -o and path**. The last two rows are `-o` and the temporary output path. Edit the flag or use **Add path only** for a positional path.
4. Save the process. In **Configure → Checks**, add **Is not empty** to reject empty results.

If the program always writes a known file, use **Specific file path** and enter the path it creates. This tells Benchline where to read. It leaves the command alone. Missing or unchanged files fail verification by default. Enable **Accept unchanged files** only if an existing result is valid. Under **Configure → Retain full output**, choose when to keep copies after cleanup.

The task working directory defaults to your home folder. A relative process directory starts at the task directory. Shared file input is relative to the task directory. Process-specific files, reference files, and result paths are relative to the effective process directory.

### Variables

A variable is a name for a value that Benchline fills in before each execution. Use one to share a setting across processes or try several values in the same benchmark.

1. In **Setup → Arguments**, choose **Use variable → New variable**. Enter the name `size` and value `1000`. Choose **Create and insert** or press Enter in the value field. The new argument passes `1000` to the program.
2. To pass a single argument like `--size=1000` instead, type `--size=` in an argument row and use its variable button to insert **size** at the cursor. Selecting text first replaces just that text.
3. Open **Variables** in the process editor or **Configure → Input & variables** to see where the value is used. Select **Cycle values** and enter `1000` and `2000` on separate lines. The first three iterations now use `1000`, `2000`, then `1000` again. Every process gets the same value for the same iteration, regardless of order. Warmups and measurements each start at the first line.
4. To fill in a longer series, choose **Generate range** below the values. Pick **Add a step** or **Double or multiply**, then enter a start, an end and the step or factor. For example, start `1024`, end `65536` and factor `2` make seven values. Check the count and preview, then choose **Use values** or **Replace values**. Your existing lines stay as they are until then, and the new ones are ordinary lines you can edit.

Steps and factors can be decimals such as `0.1`, and results are never rounded. The end is included when a step lands on it. To count down, enter an end below the start, with a factor below `1` if you multiply. A list holds up to 10,000 values and 65,536 characters. Each iteration uses one value, so the dialog tells you when the task has too few iterations to measure them all. Generating a range changes neither the iterations nor the warmups.

Select a variable in a field to inspect or replace it. You can also choose **Variables → Add as argument** to append a task variable directly. Expand **Built-in variables** to see values Benchline supplies, such as **Iteration** and **Examples folder**. In the sorting example, **Examples folder** followed by `/sort.cjs` points to the script included with the app. Its location follows the installation.

The pencil, **Edit as lines**, and exported JSON show the text form. Double braces mark a reference, so `--size={{size}}` asks Benchline to insert the value named `size`. Leave out spaces inside the braces. Benchline passes `{{ size }}` through as plain text. Values expand once. Text sent to standard input stays literal.

| Text form | Value |
| --- | --- |
| `{{input}}` | Shared input text, or the full path of a shared input file |
| `{{inputFile}}` | Path to the input file, with text materialized as a temporary file |
| `{{dir}}`, `{{output}}` | Fresh temporary directory and output path for each execution |
| `{{iteration}}`, `{{phase}}` | One-based iteration and either `warmup` or `measure` |
| `{{task}}`, `{{process}}` | Task and process names |
| `{{node}}`, `{{examples}}` | Bundled Node.js runtime and starter scripts directory |
| `{{size}}` | The task variable named `size`, if you defined one |

### Compare different input sizes

For a working example, choose **New task → Import JSON** and select [series.benchline.json](resources/series.benchline.json). In the packaged app, that file is in `resources/workloads/` beside the [example program](resources/series.cjs). Review the task and import it.

**Sum a series** compares a loop that writes to stdout with a formula that writes to a file. Both use the bundled runtime. Run the default selection to test three input sizes three times each, plus one warmup per process. **Results by input** groups the measured samples by the combination of cycling variable values. Switch metrics there or select a cell to inspect an execution.

The example cycles `size` and `expected` together. Its exact text check uses `{{expected}}` and a trailing newline with **Expand variables in expected value** enabled. This setting also works for trimmed text, contains, excludes, JSON, JSON pointers, numbers, and SHA-256. Text checks use literal values by default. For a failure you can reproduce, select **Off by one · error demo** and run again. Its failures are saved and the other processes keep running.

## Verify and analyze output

Benchline records stdout, stderr, exit status, and the selected result. The allowed exit codes default to `0`. Select a sample to see the input, command preview and result source from its saved configuration. The preview follows the selected warmup or iteration.

- **Configure → Checks** applies rules to all selected implementations. **Edit process → Checks** adds implementation-specific rules. An exact text check counts spaces and trailing newlines. After entering a newline in stdin or an exact check, choose LF or CRLF to match the program’s convention. A trimmed check ignores leading and trailing whitespace.
- Use contains, excludes, regular expression, emptiness, JSON equality, a JSON pointer, numeric tolerance, byte limits, SHA-256, a reference file, elapsed time, or peak memory. **Matches first process** compares full output digests at the same phase and iteration. The first selected process runs first as the reference. If its sample fails, comparisons that depend on it fail too, and the benchmark continues.
- **Custom validator** runs another program after timing. Choose **Use variable** in the validator’s arguments. **Result file**, **Standard output file** and **Standard error file** pass paths to captured bytes. **Exit code** passes the target’s numeric status. Their text forms are `{{result}}`, `{{stdout}}`, `{{stderr}}` and `{{exitCode}}`. You can also inspect files in `{{dir}}`. Exit zero to pass. A failure includes the validator’s diagnostic.
- **Configure → Metrics** extracts numbers from complete output, a JSON pointer such as `/stats/fps`, or the first capture group of a regular expression such as `fps=([0-9.]+)`. Use the chart's dropdown to select the metric. Missing numbers and out-of-range values are failures.

### Interpret the measurements

Benchline runs one command at a time. Wall time includes launching the target, its runtime startup, and its execution. Validators and post-run file hashing happen outside this interval. Capturing high-volume streams and retaining files can affect a command's I/O performance. Keep capture policies and machine load comparable.

Benchmark foreground programs that exit when their work is complete. On stop or timeout the native helper and runner terminate the Windows job or Unix process group. A program that starts an independent Unix session can outlive that group. Benchline closes its own pipes after a short grace period so the next process can run.

**Fastest average** compares the lowest mean time with the next lowest. The **vs. fastest** column divides each process's mean time by the fastest mean. For example, 1.50× means the process took 50% longer. To compare with your current implementation instead, open the **vs. fastest** heading and choose its process. Its row reads **Baseline** and a mark on every bar shows its mean. Below 1× is faster, so 0.50× took half as long and 2.00× took twice as long. Choose **Fastest average** in the same menu to switch back. A baseline needs a ranked process with a mean above zero and a setup that still matches the run. The choice only affects this column and lasts until you leave the run or start another. Rankings require a completed run without a run-level error. Each process must pass every planned warmup and iteration exactly once and record every measured time. A missing or repeated sample can leave one process **Partial** while others still rank.

Statistics use successful measured samples, even when you filter the inspector to show only failures. Percentiles use linear interpolation. Standard deviation uses the sample formula. CPU usage is user plus kernel CPU time divided by wall time and can exceed 100% with multiple threads. Throughput divides the configured work units by elapsed seconds.

**Compare runs** shows each process’s mean and sample count. Choose **Median** to limit the effect of outliers or **95th percentile** to expose a slow tail. Both values, B minus A and the percentage follow that statistic for the selected metric. Faster samples have higher throughput, so the 95th percentile of throughput describes the fastest ones. Benchline keeps your choice when you swap runs, switch metrics, return from a report or restart. A new comparison starts with the mean.

For example, **1/3 samples** means one of three planned iterations contributed a successful measurement. To show B minus A, both runs must finish without a run-level error. The process must pass every execution in both runs, including warmups, and report the selected metric in matching units for every measured iteration. Otherwise the row explains why the change is unavailable and keeps each value in its original unit. A zero baseline still shows the difference, but no percentage.

The native helper uses OS resource accounting. Linux uses `wait4`, including usage charged for reaped children. Windows reports the launched process's CPU time, page faults, and peak working set. Peak memory is not a sum across a process tree. Very short commands can have CPU times below the OS accounting resolution. Unavailable counters display a dash. The sidebar meters describe the whole machine.

## Settings and recovery

Set common run options in **Settings → Task defaults**. New tasks follow these values. An edit under **Configure** pins that option for the task. Click its override to follow the global default again, or choose **Use all defaults**. Older tasks saved without inheritance information keep their original values until you remove the overrides. Each task can also control its output previews independently.

**Settings → Shortcuts** records key combinations and flags conflicts. By default, use `Ctrl K` to find tasks, processes or saved runs, `Ctrl Enter` to run a selection and `Ctrl Z` or `Ctrl Shift Z` to undo or redo task edits. In search results, the arrow keys move the highlight and keep it in view, and `Enter` opens the highlighted result. A search lists up to 50 saved runs and notes when more match. **Help & shortcuts** shows your current bindings. **Reset preferences** preserves tasks, overrides, runs and output files.

Benchline saves task changes locally. Reopening restores the sidebar, window placement, active view and chart choices. From a report, use **Back to run history** to return to your filters and checked runs or **Back to comparison** to return to the same A/B order, metric and statistic, even after a restart. Opening A or B keeps both loaded reports available for the return trip. Leaving the comparison for run history releases them. An unfinished task or process reopens for review. Choose **Cancel → Discard changes** to remove its recovery copy.

If a workspace save fails, keep Benchline open, check disk space and folder permissions, then choose **Retry saving**. Benchline saves the latest changes and clears the recovery copy for the completed edit. Newer unfinished edits still reopen for review.

### Local data and trust

Only run programs and validators you trust. They run with your permissions. **Task options → Export task** saves a configuration. **New task → Import JSON** lets you review a task or exported run and save a separate copy without running anything. Both import and **Run again** show selected commands, custom validators, paths and environment override names for the first measured iteration. Expand a changing executable, a shortened command or **Changing values in arguments and paths** to check what can differ across iterations. Only **Full configuration as JSON** shows environment override values. Confirming **Run again** uses the report’s saved settings and reads programs and files from this computer. It preserves an existing task or adds the saved task if missing.

History contains configuration snapshots, machine details, and a journal of completed samples. A stopped or interrupted run retains completed records. Deleting a task leaves its history intact. Deleting a run also removes its retained output copies. Open the data folder from **Settings → Data & backups**. To isolate a workspace, set `BENCHLINE_DATA_DIR` to a separate absolute directory before launch.

| Under **Data & backups** | What happens |
| --- | --- |
| **Back up workspace** | Writes a checksummed `.benchline-backup` file with saved tasks, preferences, session layout, run data and retained output files. External programs and input files stay at their original paths. |
| **Restore workspace** | Verifies and stages the backup, then shows a review. Confirm to replace the workspace. A recovery copy remains in a sibling folder named `workspace-previous-…`. |
| **Import run report** | Adds a JSON report to history with a fresh ID. This keeps measurements, errors, the saved configuration and output previews. Full retained files require the workspace backup. |

To revert a restore, quit Benchline, rename the current `workspace` folder to a spare name, then rename the desired `workspace-previous-…` folder to `workspace`. Reopen the app and verify your history before removing any copies.

Previews keep up to 4 KiB per stream or file. Text-based checks and custom metrics read up to 8 MiB and report an error on larger output. Digests and file comparisons cover the entire result. Use **Retain full output** for copies on failure or on every execution. Temporary files are cleaned up after each execution. Files a command writes outside its temporary directory stay where it writes them.

Task inputs, arguments, drafts and explicit environment overrides are saved in plain text. Avoid embedding secrets. Disabling previews does not remove diagnostic snippets in failed checks. Keep backups private. Review CSV and JSON before sharing. CSV includes all samples, errors, and cycling variables in `input.*` columns. JSON also includes configuration, machine data, digests, and previews.

To post results in a pull request or issue, open a saved run and choose **Export → Markdown · Summary**. You can also choose **Share Markdown summary** from the run menu above the chart or the **⋯** menu in **Run history**. Preview the wall times, sample counts and failure counts before copying. The summary identifies example data. It numbers the processes unless you turn on **Include process names**. Commands, arguments, inputs, paths, machine details, run labels, errors and output stay out either way. Relative times cover only processes that passed every execution of a completed run.

Review the text, then choose **Copy Markdown**. If Benchline can’t reach the clipboard, it selects the text so you can press `Ctrl C`. Benchline never sends the summary itself.

### Updates and feedback

**Moving from a portable copy?** Close it, [install Benchline](#install-benchline) and open the installed app with the same data directory. Your tasks, settings and history carry over. Past reports retain the version that recorded them. This one-time installation also works for the original 1.x builds, whose updater treats 0.x as an older release.

New workspaces default to Stable, even when you start with a Nightly installer. In **Settings → Updates**, changing the release channel immediately checks Stable or Nightly, even with automatic checks turned off. Choose **Install update → Restart now** to switch builds, or **Save changes** to keep the channel for later. **Cancel** discards an unsaved selection and leaves any staged update intact.

If the channel change fails to save, Benchline keeps using your previous **Save output previews** and **Live system usage** settings.

Select **Update available** in the workspace title bar to review a new release. Once Benchline downloads and verifies it, **Update ready** opens the restart option. Notifications stay inside Benchline.

By default, the installed app checks GitHub shortly after startup and every six hours. If a benchmark or another operation is in progress, Benchline retries once a minute until idle. In **Settings → Updates**, you can turn off **Automatic update checks** and **Update notifications** independently. **Check for updates** still works manually. The running version stays visible while you preview a channel. Benchmarking works offline.

Benchline verifies signed updates before staging and again on launch. A failed trial leaves the previous build available. If a release requires a new Electron runtime, close Benchline and run the new installer from [GitHub Releases](https://github.com/AlexisSliwak/benchline/releases). For a connection error, check your network and choose **Try again**.

**Settings → Diagnostics** shows the last 250 local application events. The log uses predefined events and error categories and excludes command text, paths, environment and output. Benchline sends no analytics or crash reports. **Help & shortcuts → Report a bug or suggest a feature** opens a draft in [GitHub Issues](https://github.com/AlexisSliwak/benchline/issues). Check it for private information before opening the link. Recent diagnostic events are optional. Submit separately on GitHub to post publicly.

## Build from source

Use the repository root, Node.js 22.12 or later, and npm. Node.js 24 was used for verification. A C compiler builds the native probe. Linux needs a desktop display and the libraries used by Electron, including GTK 3, NSS, ALSA, and GBM. Under WSL, use Linux Node.js and npm inside a distribution with GUI support. Install dependencies separately on each OS.

```bash
npm ci
npm start
```

The first build or launch may download Electron. The app opens directly into the task workspace. No web server, account, or database service is needed.

The build uses `cc` on Linux and macOS, and `cl` in a Windows developer environment. Set `CC` to select another compiler. Without a compiler or an existing probe, development runs retain wall time, exit status, and outputs. Packaging requires the native helper.

| Command | What it verifies or produces |
| --- | --- |
| `npm run typecheck` | TypeScript checks for the renderer and desktop code |
| `npm test` | Real command, validation, measurement, storage, and recovery tests |
| `npm run test:ui` | Isolated Electron workflows with Playwright, including run planning, saved rankings, sample navigation, chart hover, comparisons, process setup, variable insertion and cycling, editing beside a long shared input, binary input and output, restart, import, export, cancellation, keyboard search, and long charts with failed samples |
| `npm run test:standards` | Desktop preferences, draft recovery, session layout, backup restoration, diagnostic and feedback workflows |
| `npm run test:layout` | Workspace, task setup, sample inspector, and process editor checks at seven window sizes, reachable task, report and comparison controls in work areas from 720×540 with the sidebar open or collapsed, both process editor themes, crowded chart tooltips, and captures under `test-results/` |
| `npm run package` | Unpacked desktop app under `release/` |
| `npm run dist` | App folder, installer and checksums for the build system. Linux builds both DEB and RPM. |

Windows setup uses NSIS 3.09 or newer (`makensis`). Linux packaging uses `dpkg-deb` and `rpmbuild`. On x64 Linux with NSIS and a MinGW-w64 cross-compiler, `npm run dist -- --windows` also builds Windows x64. Set `CC_FOR_WINDOWS` if the compiler is named differently from `x86_64-w64-mingw32-gcc`. Installers target Windows and Linux x64.

See [release verification](docs/releases.md) for signing, checksums and exercising both channels with `npm run test:channels`. Read [project guidance](AGENTS.md) before changing the benchmark, storage or update contracts.
