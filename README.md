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

For the Linux commands, use the directory and filename of your download. Open **Benchline** in your application menu or run `benchline` as your usual user. Your package manager removes the `benchline` package. It leaves your home directory, including the workspace and downloaded builds, in place.

On Windows, uninstall from **Settings → Apps → Installed apps**. The uninstaller keeps your data by default. For a default profile opened by this installation, you can select **Also delete my local Benchline data** and confirm with **Delete data**. This permanently removes tasks, drafts, preferences, history, retained outputs, local recovery copies, diagnostics and caches. Back up anything you need first. Exported backups, external projects and custom data directories stay in place.

The installers have no publisher signature. Check your download against the release’s `SHA256SUMS.txt` file. Benchline downloads and verifies the signed `.blupdate` files itself.

## Run a benchmark

1. Open **Sorting algorithms**. The first chart is a labeled example recorded on a reference machine. The example commands run locally using the bundled runtime.
2. Select processes for the next run. Open **Configure** to adjust iterations, warmups, timeout, delay, execution order and output retention. For a final check, use the arrow beside **Run benchmark** and choose **Review run plan**. Inspect the commands, validators, output settings and scheduled delays. **Preview execution order** lets you jump to a warmup or measurement. Shuffled positions are chosen at run time. You can add or reuse a run label here.
3. Choose how to run the selection.
   - **Run once** immediately executes each selected command with its real input and checks, using the first cycling values and no warmups. Commands and validators can change files. Use **Find results** to search names and errors or **Show running** to jump to the active process. Editing or leaving clears these temporary results. Benchline keeps no output copies or history entry.
   - **Run options → Run one iteration** lets you try a later input without running the whole plan. Pick an iteration or warmup, then check the expanded commands, cycling values and validators. Choose **Run iteration** or **Run warmup** to execute just that round. Retries use the same round. Like **Run once**, this leaves history unchanged.
   - **Run benchmark** starts the full run. **Pause** lets the current execution and checks finish, then waits before launching the next command. **Cancel pause** withdraws a pending request. **Resume** continues in order. Paused time is excluded from the active timer and shown in the saved report. **Stop benchmark** also works while paused and keeps completed samples. If you switch tasks, the title bar links back to the run. The completion message offers **Open report** when notifications are enabled.
4. Open the timing summary, a chart point, or a process to inspect its samples. Select a bar or use the arrow keys to step through the command preview, output, and checks for each execution. Stripes mark warmups and red marks failures.
5. Open **Run history** to review a report. To compare two runs of the same task, check the baseline first, then the second run, and choose **Compare selected**. **Run again** uses the saved configuration. Executables and external input files are read again from disk. To edit a separate copy with its own run settings, choose **Create task from run**.

After **Run once**, **Review retry** shows all completed failures and any required output reference, even if filters hide some rows. Only **Run retry** starts that selection. **Compare attempts** puts the original and latest retry side by side. Select a retry count to filter by outcome. **Run selection again** immediately repeats the full selection and clears both sets.

To check your edits before running, choose **Review run plan → Compare setup with a saved run**. A is the saved setup and B is the current plan. The picker starts with your saved baseline if you have one. Choosing **Configuration changed** above the process table opens the same review against the displayed result. The list names changed fields and hides argument, path and environment values.

During a benchmark, **Est. work left** appears once each selected process has a measured time. It uses each process’s average and the gaps between unfinished commands. It counts the current execution in full and excludes setup, checks, pauses and saving. It disappears after a failure.

### Reuse a task

Choose **New task → Templates** before editing the form. The built-in examples use local defaults for options such as timeouts and output retention. Choose **My tasks** to keep a saved task’s settings, input, variables, checks and metrics. Include individual processes, choose **Selected only**, or choose **Setup only** for an empty process list. Check the output reference when omitting a process.

**Use template** fills a recoverable draft. Review the plan and choose **Create task**. The original task and its history stay unchanged. No commands run during setup.

### Choose processes

Choose **Filter processes** or press `Ctrl F` to search names and displayed command previews. Filter by selection or status, including **Partial**. Shift-click a checkbox or hold Shift while using the arrow keys on a checkbox to select a visible range. The header checkbox and **Invert shown selection** affect only visible rows. Click the count of selected processes outside the filters to reveal them. **Select only matches** replaces the entire selection. Undo reverses a bulk edit in one step.

Use **Move to position** to preview the new neighbors and any change in output reference. On a process row, `Alt ↑` and `Alt ↓` move one place in task order. Moving clears the filters and sorting so you can check the new order.

For **Matches first process**, the outlined dot marks the output reference. Use a process’s **⋯ → Set as output reference** to select it and move it to the top. **Select failures and reference** keeps the saved reference in the retry. If it has moved below a failing candidate, move it back first. A comparison needs at least two selected processes.

A full run allows 20,000 executions, including warmups. **Adjust run plan** offers a smaller plan when the selection exceeds the limit. It reduces measured iterations first and leaves at least one per process. **Undo run plan change** restores the previous options. You can also select fewer processes or use **Run once**.

### Read the chart

Hover over a legend entry or focus it to highlight its series. Select it to toggle visibility. Shift-click or press `Shift Enter` on an entry to isolate one process. **Show all** brings the other lines back.

When several readings fit in one pixel, the line keeps the first, last, lowest and highest readings in that column. Zoom in or use the arrow keys to inspect individual samples. Every failure stays marked.

The table checkboxes only change the next run. If you edit a process or shared settings, affected rows show **Changed** and hide the old measurements. Renaming counts only where a command, path or expanded check uses `{{task}}` or `{{process}}`. Output preview settings don't affect measurements. Choose **Saved samples** to inspect the original command and its results. The chart and rankings still show the saved run.

Focus the plot and press `←` or `→` to move through iterations. `Home` and `End` jump to the first and last visible iteration. Use `↑` or `↓` to select a process and Enter to inspect its sample. Page Up and Page Down scroll a long list of readings. You can also hold Shift and scroll over the plot. In full screen, scrolling alone is enough.

**Explore chart** (`E`) searches processes, filters failures and sorts by failure count, lowest reading or highest reading. Isolate one process or show only the matches. On the plot, `F` and `Shift F` visit measured failures. `L` and `H` jump to the lowest and highest successful readings in view.

Drag across the plot to zoom, press `+` or `-` to zoom around a reading, or press `G` and enter an iteration or inclusive range such as `20-50`. Use `Shift ←` and `Shift →` to move by one range. Press `0` to reset or `Escape` to cancel a drag. Statistics and rankings still cover the full run.

## Bring your own commands

Choose **Add process → Setup** or **Edit** and name the process. Use **Paste command** for one line such as `{{node}} -p "1 + 2"`. If you pasted into **Executable**, choose **Review as command**. Check the rows before choosing **Use command** or **Replace command**. Single or double quotes group spaces, `""` passes an empty argument, and `\"` inserts a double quote outside single quotes. Ordinary Windows paths keep their backslashes. Benchline expands its own variables without a shell, so `$HOME` stays literal. Leave out pipes and redirects. Paste accepts right-to-left text but rejects invisible direction controls, even inside quotes. For direct entry, type a program on PATH or browse for it. Each field accepts spaces without quotes. For scripts, choose the interpreter and use **Add file path** for the script. Lists of more than 64 arguments appear one per line in the review and open in **Edit as lines** unless a value contains a line break. Choose **Edit rows** to move or remove single arguments.

To add several programs at once, choose **Paste commands** beside **Add process**. Put one command on each line. Blank lines are ignored. **Review commands** points to malformed lines and repeated executable and argument lists. Expand each command to check its arguments, edit the names and select processes for the next run. Add every row or keep the first of each repeated command. Either choice is one undoable edit. New processes use task input and stdout by default.

### Compare values of one argument

For a process such as `encoder --quality 75 image.png`, open **⋯ → Create variants**. Choose the argument containing `75` and enter `60`, `80` and `90` on separate lines, or choose **Generate range**. You can also append a new argument. Each nonblank line becomes one value, including spaces and quotes. Task variables expand as usual.

Choose **Review variants** and expand a row to check the full argument list. The copies inherit the original input, environment, working directory, output settings and checks. Check any fixed output paths and **Matches first process** rules before running.

Give the copies descriptive names and select the ones to run. If values repeat or match the original, you can add every copy or just the first copy of each new value. Adding the batch leaves the original in place and runs nothing. **Undo task edit** removes the batch in one step. If a large process is too big to copy across the batch, use fewer values or move its input to the task.

### Edit commands and arguments

**Setup → Copy from process** lets you reuse an executable, a working directory or selected arguments. Append arguments, insert them before a numbered position or replace the list. Choose **Paste** beside **Arguments** to keep the first word as an argument.

In argument rows or selected lines, use `Ctrl F` to find, `Ctrl H` to preview a literal replacement, `Ctrl D` to duplicate, or `Alt ↑` and `Alt ↓` to move. A bulk replacement can add up to 4,194,304 characters per edit. **Undo** reverses the last argument operation while keeping your other edits.

Under **Environment → Paste or copy overrides**, paste one `NAME=value` per line or choose another process. Blank lines and lines starting with `#` are ignored. Spaces after `=`, extra equals signs and quotes are literal. New names start checked. Select an existing name explicitly to replace it. Use **Show values** to review the text. Avoid secrets because tasks and reports store these values in plain text.

The process table shows the command for the first measured iteration. In **Edit**, use the arrows in **Command preview** or select the iteration number to jump to a particular warmup or measurement. **Show paths** reveals the bundled runtime and examples folder on this computer. Temporary paths get descriptive labels until the program runs. The preview shortens long values. Editing, previewing and saving never start the program.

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

You can also set shared input in **Configure → Input & variables**. For text, check the UTF-8 byte count, choose line endings, or add or remove a final newline. If you pass input or output paths as arguments, you can undo the inserted paths.

When you edit shared input or variables from the process editor, those changes save with the process. **Revert** resets the shared changes and keeps the process edits. If you change every field of a saved task or process back to its saved value, **Cancel** closes without asking once Benchline removes the recovery copy. If removal fails, the editor stays open and shows the error. After saving, **Undo task edit** reverses the whole edit.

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
4. To fill in a longer series, choose **Generate range** below the values. Pick **Add a step** or **Double or multiply**, then enter a start, an end and the step or factor. For example, start `1024`, end `65536` and factor `2` make seven values. Check the count and preview, then choose **Use values** or **Replace values**. Turn on **Append to current list** to keep existing lines and add the new values below them. Your existing lines stay as they are until then, and the new ones are ordinary lines you can edit.

Steps and factors can be decimals such as `0.1`, and results are never rounded. The end is included when a step lands on it. To count down, enter an end below the start, with a factor below `1` if you multiply. A list holds up to 10,000 values and 65,536 characters. Each iteration uses one value, so the dialog tells you when the task has too few iterations to measure them all. Generating a range changes neither the iterations nor the warmups.

Choose **Review lines** to search a cycle list. In the list editor, `Ctrl F` finds text and `Ctrl G` jumps to a line number. Filter to repeats, empty lines or unmeasured values. **Edit matches** previews which lines will change when you keep, remove, replace or repeat them. You can undo and redo the edit.

Use **Preview combinations** to check which lines occur together. Each list wraps independently. Jump to an iteration or return to its source lines. The preview flags uneven coverage, missed combinations and inputs used only during warmups. In **Configure**, you can extend the plan through the next whole cycle when it fits the execution limit.

If a list is longer than the measurement plan, **Configure → Input & variables** can increase the iteration count to cover it when the plan fits the run limit. Warmups stay unchanged. **Rename in task** updates references across processes, including unselected ones, paths, environment values and checks that expand variables. Literal text and saved runs stay unchanged.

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

Choose **New task → Templates → Sum a series** and select **Use template**. The same example is available as [series.benchline.json](resources/series.benchline.json) through **New task → Import JSON**. The packaged file is in `resources/workloads/` beside the [example program](resources/series.cjs).

**Sum a series** compares a loop that writes to stdout with a formula that writes to a file. Both use the bundled runtime. Nine iterations test three input sizes three times each. **Results by input** groups the measured samples by cycling values. Choose mean, median or 95th percentile and sort by a process. Search within a variable or choose **With failures**. Open the first column to see the exact values. Select a cell to inspect that metric, then choose **Same input** to follow matching values across cycles.

The example cycles `size` and `expected` together. Its exact text check uses `{{expected}}` and a trailing newline with **Expand variables in expected value** enabled. This setting also works for trimmed text, contains, excludes, JSON, JSON pointers, numbers, and SHA-256. Text checks use literal values by default. For a failure you can reproduce, select **Off by one · error demo** and run again. Its failures are saved and the other processes keep running.

## Verify and analyze output

Benchline records stdout, stderr, exit status, and the selected result. The allowed exit codes default to `0`. Select a sample to see the input, command preview and result source from its saved configuration. **Minimum** and **Maximum** jump to the first successful measured sample with that value. **Copy SHA-256** copies the digest even when the output preview was disabled.

To retry a saved execution, choose **Review sample run** in the inspector. Review the saved command and any reference process needed by **Matches first process**. **Run sample** starts those commands once at the original phase and iteration using the programs and files currently on this computer. No preceding steps run. **Back to sample** returns to the original result. Your task, selection and history stay unchanged.

**Inspect error** opens the latest failed execution. Expand **Review failures** to search messages and iteration numbers or filter by process and phase. **Group by error** counts each exact message once per execution. One failure can have several messages. Select a group to inspect the matching samples or copy the diagnostic.

Press `Ctrl F` in the inspector to find errors or text in saved previews. Choose **Iteration** or **Exit code** for an exact number. Enter and Shift+Enter move between matches. **Show escapes** reveals spaces and line endings. **Show bytes** numbers the binary preview from one. Copy keeps the original text or hex.

In **Compare output**, choose another selected process at the same phase and iteration. Compare the result, stdout, stderr or exit code. Full byte counts and SHA-256 digests can reveal changes beyond the previews. When possible, the inspector points to the first visible differing text position or binary byte. Step between differences within the current filters.

Choose **Pin sample** to compare other executions of the same process against one exact record. Check the input values when comparing different iterations. Choose **Pin current instead** to change the reference.

Duplicate an existing check or custom metric to reuse its settings. If a check or metric prevents saving, the editor opens the affected section and highlights the row.

To try a check or metric before running a command, choose **Test with sample output**. Enter up to 65,536 characters for each relevant stream and choose **Test checks** or **Test metrics**. The two-second preview accepts regex patterns up to 4,096 characters. It skips checks needing files, commands, variable expansion, a reference process or actual measurements. Sample text stays out of drafts and reports.

- **Configure → Checks** applies rules to all selected implementations. **Edit process → Checks** adds implementation-specific rules. An exact text check counts spaces and trailing newlines. After entering a newline in stdin or an exact check, choose LF or CRLF to match the program’s convention. A trimmed check ignores leading and trailing whitespace.
- Use contains, excludes, regular expression, emptiness, JSON equality, a JSON pointer, numeric tolerance, byte limits, SHA-256, a reference file, elapsed time, or peak memory. **Matches first process** compares full output digests at the same phase and iteration. The first selected process runs first as the reference. If its sample fails, comparisons that depend on it fail too, and the benchmark continues.
- **Custom validator** runs another program after timing. Choose **Use variable** in the validator’s arguments. **Result file**, **Standard output file** and **Standard error file** pass paths to captured bytes. **Exit code** passes the target’s numeric status. Their text forms are `{{result}}`, `{{stdout}}`, `{{stderr}}` and `{{exitCode}}`. You can also inspect files in `{{dir}}`. Exit zero to pass. A failure includes the validator’s diagnostic.
- **Configure → Metrics** extracts numbers from complete output, a JSON pointer such as `/stats/fps`, or the first capture group of a regular expression such as `fps=([0-9.]+)`. Use the chart's dropdown to select the metric. Missing numbers and out-of-range values are failures.

### Interpret the measurements

Benchline runs one command at a time. Each execution starts a fresh target with separate output streams. For repeated commands, Benchline can reuse native measurement helpers when every selected process has a fixed launch configuration and no standard input. A run uses the same stream layout for all participants. Wall time includes launching the target, its runtime startup, and its execution. Validators and post-run file hashing happen outside this interval. Capturing high-volume streams and retaining files can affect a command's I/O performance. Keep capture policies and machine load comparable.

Benchmark foreground programs that exit when their work is complete. On stop or timeout the native helper and runner terminate the Windows job or Unix process group. A program that starts an independent Unix session can outlive that group. Benchline closes its own pipes after a short grace period so the next process can run.

**Fastest average** compares the lowest mean time with the next lowest. The **vs. fastest** column divides each process's mean time by the fastest mean. For example, 1.50× means the process took 50% longer. To compare with your current implementation instead, open the **vs. fastest** heading and choose its process. Its row reads **Baseline** and a mark on every bar shows its mean. Below 1× is faster, so 0.50× took half as long and 2.00× took twice as long. Choose **Fastest average** in the same menu to switch back. A baseline needs a ranked process with a mean above zero and a setup that still matches the run. The choice only affects this column and lasts until you leave the run or start another. Rankings require a completed run without a run-level error. Each process must pass every planned warmup and iteration exactly once and record every measured time. A missing or repeated sample can leave one process **Partial** while others still rank.

Statistics use successful measured samples, even when you filter the inspector to show only failures. Percentiles use linear interpolation. Standard deviation uses the sample formula. CPU usage is user plus kernel CPU time divided by wall time and can exceed 100% with multiple threads. Throughput divides the configured work units by elapsed seconds.

The native helper uses OS resource accounting. Linux uses `wait4`, including usage charged for reaped children. Windows reports the launched process's CPU time, page faults, and peak working set. Peak memory is not a sum across a process tree. Very short commands can have CPU times below the OS accounting resolution. Unavailable counters display a dash. The sidebar meters describe the whole machine.

### Compare saved runs

In **Run history**, combine words from the task name and run label. Your sort order survives a restart. Use the arrow keys to move across pages, Home or End to jump to either end and Enter to open a report.

Choose **Filter by date** to limit results by local start date. Choose **Today**, **Yesterday**, a calendar date, or **Show runs on** a date in the row menu. Use **Show task runs** to find a partner for the selected baseline. A run’s **Compare with previous** action uses the last strictly earlier run of the same task, skipping examples and copies with the same start time.

To compare future results against a known run, choose **Save as baseline** from its menu or pin run A in **Compare runs**. Use **Compare with saved baseline** beside the chart to put the saved run in A and the displayed run in B. You can keep one baseline per task for up to 40 tasks. Find them with the **Baselines** status filter in history. Selecting or swapping a pair leaves the saved baseline alone. **Use saved** puts it back in A.

Clearing a baseline keeps the report. Deleting that report clears the baseline. If Benchline temporarily can’t read the report’s header, it remembers your choice. Reopen Benchline once the file is readable again.

**Compare runs** shows each process’s mean and sample count. Choose **Median** to limit the effect of outliers or **95th percentile** to expose a slow tail. Both values, B minus A and the percentage follow that statistic for the selected metric. Faster samples have higher throughput, so the 95th percentile of throughput describes the fastest ones. Benchline keeps your choice when you swap runs, switch metrics, return from a report or restart. A new comparison starts with the mean.

Search by either saved process name, even after a rename. Filter by direction, unchanged results or unavailable comparisons. Time and throughput use **Faster** and **Slower**. For other metrics, look for **Higher** and **Lower**. Select a column heading to sort, again to reverse, and once more to return to baseline order. Open an A or B reading to inspect its samples without editing the saved configuration.

Enter `5` in **Min. change** to show increases or decreases of at least 5%. This uses the unrounded percentage. A positive minimum hides rows without a percentage and shows how many were hidden. Clear the minimum to see them again.

**Share comparison** previews the visible rows in their current order as Markdown or a spreadsheet (TSV). It includes the built-in metric, statistic, sample counts and any reasons a change is unavailable. The preview flags example data and differing setups. It lists active filters and how many processes the minimum hid for lack of a percentage. A name filter appears without its search text.

Process numbers follow the original comparison order even after filtering. Turn on **Include process names** to use names from B when available. Commands, raw error messages, search terms, run labels and custom metrics stay private. Only **Copy Markdown** or **Copy TSV** writes the preview to the clipboard.

Expand **What changed?** to see which settings, processes and machine details differ. Sensitive fields such as arguments and environment overrides are identified by name without printing their contents. If a report fails to open, retry that side independently.

For example, **1/3 samples** means one of three planned iterations contributed a successful measurement. To show B minus A, both runs must finish without a run-level error. The process must pass every execution in both runs, including warmups, and report the selected metric in matching units for every measured iteration. Otherwise the row explains why the change is unavailable and keeps each value in its original unit. A zero baseline still shows the difference, but no percentage.

In a comparison, **Compare outputs** pairs saved records by process ID, phase and iteration, including failures. Missing or ambiguous pairs stay unavailable. Open either side to inspect the exact recorded sample.

## Settings and recovery

Set common run options in **Settings → Task defaults**. Expand **Review task overrides** to see which tasks would change before saving. Filter by task name, expected changes or existing overrides. New tasks follow these values. An edit under **Configure** pins that option for the task. Click its override to follow the global default again, or choose **Use all defaults**. Older tasks saved without inheritance information keep their original values until you remove the overrides. Each task can also control its output previews independently.

Theme and spacing changes preview immediately. Select the count of unsaved sections to review changed settings and jump to one with Enter. **Revert section** restores the saved values for just that section. **Cancel** discards the preview.

Use **Filter tasks** in the sidebar or press `/` while a task there has focus. Match task and process names, then press Enter to open the first match. Sort by name, recent use or process count. Hover over a task or tab to its pin button to keep it above the sorted list. Sorting and pinning leave the saved task order alone.

**Settings → Shortcuts** records key combinations and offers to swap conflicting shortcuts when a direct exchange is possible. By default, use `Ctrl K` to find tasks, processes, saved runs or actions like **New task** and **Settings**. Open search without typing to revisit recent tasks and reports. Use the arrow keys and `Enter` to open a result. Filter by **Tasks**, **Processes**, **Runs** or **Actions**, or use `Alt 1` through `Alt 5` to switch scopes starting with **All**. Browse a scope without typing. A process query can combine its name with its task, such as `radix algorithms`. Opening it focuses the row. **Actions** opens editors and settings sections without executing commands. **Show more runs** and **Show more processes** reveal another 50 matches at a time. Keep a task near the top of the sidebar with **Task options → Pin task**. You can pin up to 50 tasks.

Use `Ctrl Enter` to run a selection and `Ctrl Z` or `Ctrl Shift Z` to undo or redo task edits. In the task and process editors, `Alt 1` through `Alt 4` switch tabs and `Ctrl S` saves. Your configured workspace shortcuts take precedence over process and history search.

Press `F1` in the workspace for **Help & shortcuts**. Search for an action or key combination, including shortcuts specific to each editor and chart. **Shortcuts → Customize shortcuts** opens Settings. You can restore the defaults or undo a key change. In Settings and Help, `Ctrl F` or `⌘ F` returns to search. **Reset preferences** turns off automatic checks and downloads and preserves tasks, overrides, runs and output files.

Benchline saves task changes locally. Reopening restores the sidebar, window placement, active view and chart choices. From a report, use **Back to run history** to return to your filters and checked runs or **Back to comparison** to return to the same A/B order, metric and statistic, even after a restart. Opening A or B keeps both loaded reports available for the return trip. Leaving the comparison for run history releases them. An unfinished task, process or command batch reopens for review. Batch recovery keeps names and selection choices for unchanged commands. Choose **Cancel → Discard changes** to remove its recovery copy.

Benchline groups rapid draft and view changes into short writes. Switching tasks saves the selection with the view. If a workspace save fails, keep Benchline open, check disk space and folder permissions, then choose **Retry saving**. Newer unfinished edits still reopen for review. If the window crashes, choose **Reload workspace** to recover the editor and reconnect to a running benchmark. If a benchmark cannot start, correct the reported problem and retry with the same label or reviewed configuration.

### Local data and trust

Only run programs and validators you trust. They run with your permissions. **Task options → Export task** saves a configuration. **New task → Import JSON** lets you review a task or exported run and save a separate copy without running anything. Both import and **Run again** show selected commands, custom validators, paths and environment override names for the first measured iteration. Expand a changing executable, a shortened command or **Changing values in arguments and paths** to check what can differ across iterations. Only **Full configuration as JSON** shows environment override values. Confirming **Run again** uses the report’s saved settings and reads programs and files from this computer. It preserves an existing task or adds the saved task if missing.

When reviewing multiple commands, press `Ctrl F` or `⌘ F` to find a name or command in the displayed previews. **Find among** narrows matches to groups such as custom validators or changing executables. Press `Enter` or `Shift Enter` to move between matches. The search leaves every command visible and skips hidden configuration values.

When you import or restore a task, run options that differ from your local defaults become task overrides. You can remove them in **Configure**. Creating a task from a saved run or rerunning it keeps disabled output previews off.

History contains configuration snapshots, machine details, and a journal of completed samples. Benchline appends each sample before showing it. After each sample it syncs pending writes if it has collected 16 samples or at least 250 ms have elapsed since the last sync. It also syncs when a pending pause takes effect after a sample and at the end of the run. After an app crash, Benchline recovers complete records. A power loss can discard the last unsynced batch.

Wait for a run to finish or stop it before exporting it. Deleting a task leaves its history intact. Deleting a run also removes its retained output copies. If an output file is locked, close it and restart Benchline to finish cleanup. Open the data folder from **Settings → Data & backups**. To isolate a workspace, set `BENCHLINE_DATA_DIR` to a separate absolute directory before launch.

| Under **Data & backups** | What happens |
| --- | --- |
| **Back up workspace** | Writes a checksummed `.benchline-backup` file with saved tasks, preferences, session layout, run data and retained files linked to recorded samples. Save unfinished edits first. Local drafts stay out of the backup. External programs and input files stay at their original paths. |
| **Restore workspace** | Review which tasks and runs will be added, removed or replaced. **Review newer runs** lists runs made since the backup. Retained output files are replaced without comparing their contents. Check **How to undo a restore** before choosing **Replace workspace**. The computer keeps its automatic update choices. A recovery copy remains in a sibling folder named `workspace-previous-…`. |
| **Import run report** | Review measurements, warmups, failures, previews and retained file references. A matching task ID and start time flag a possible duplicate. Use **Compare with history** to check outcomes and sample counts. **Add to history** creates a separate copy. Full retained files require a workspace backup. |

Wait for workspace edits to finish saving before backing up or restoring. If a save fails, close Settings and choose **Retry saving**.

Choose **Cancel transfer** while exporting a CSV or JSON report, writing a backup or checking a backup or report. Canceling leaves the original workspace and any existing export intact. To revert a completed restore, quit Benchline, rename the current `workspace` folder to a spare name, then rename the desired `workspace-previous-…` folder to `workspace`. Reopen the app and verify your history before removing any copies.

Previews keep up to 4 KiB per stream or file. Text-based checks and custom metrics read up to 8 MiB and report an error on larger output. Digests and file comparisons cover the entire result.

Use **Retain full output** for copies on failure or on every execution. With **On failure only**, Benchline can keep small stdout and stderr streams in memory until checks finish. Larger streams and custom validators still use temporary files. Benchline cleans up temporary files after each execution. Files a command writes outside its temporary directory stay where it writes them.

Task inputs, arguments, drafts and explicit environment overrides are saved in plain text. Avoid embedding secrets. Disabling previews does not remove diagnostic snippets in failed checks. Keep backups private. Review CSV and JSON before sharing. CSV includes all samples, errors, and cycling variables in `input.*` columns. JSON also includes configuration, machine data, digests, and previews.

To post results in a pull request or issue, open a saved run and choose **Export → Markdown · Summary**. You can also choose **Share Markdown summary** from the run menu above the chart or the **⋯** menu in **Run history**. Preview the wall times, sample counts and failure counts before copying. The summary identifies example data. It numbers the processes unless you turn on **Include process names**. Commands, arguments, inputs, paths, machine details, run labels, errors and output stay out either way. Relative times cover only processes that passed every execution of a completed run.

Choose a measured built-in metric or keep wall time. Automatic ratios use the highest eligible mean for throughput and the lowest for other metrics. To compare with a specific process, select a baseline with a positive mean or choose **No ratios** to omit the column. Custom metric names, units and values stay private. For a spreadsheet, choose **Spreadsheet (TSV)**, preview the table or text, then choose **Copy TSV**.

Choose which columns to include. **Median** and **Min–max** start selected. **95th percentile** and **Variation** are optional. Variation is the sample standard deviation divided by the mean, expressed as a percentage. Review the text, then choose **Copy Markdown**. If Benchline can’t reach the clipboard, it selects the text so you can press `Ctrl C`. Benchline never sends the summary itself.

### Updates and feedback

**Moving from a portable copy?** Close it, [install Benchline](#install-benchline) and open the installed app with the same data directory. Your tasks, settings and history carry over. Past reports retain the version that recorded them. This one-time installation also works for the original 1.x builds, whose updater treats 0.x as an older release.

New workspaces default to Stable, even when you start with a Nightly installer. **Settings → Updates** shows the running version and channel separately from a pending switch. Look for download sizes and a warning when a channel change would install an earlier version. Expand **What’s New** for the current build or an offered release.

At first launch, the installed app asks whether to check GitHub Releases automatically. **No thanks** keeps checks manual. **Allow checks** checks the selected channel shortly after launch and every six hours. If a benchmark or another operation is in progress, Benchline retries once a minute until idle. Earlier versions checked by default, so you may see the question once after upgrading. A previous opt-out stays in effect.

Select the version in the title bar to review a release, or dismiss the notice. Turn off **Update notifications** to mute notices while keeping checks enabled. **Check for updates** works manually, including in development builds. Benchmarking works offline.

1. Choose **Stable** or **Nightly** to check that channel immediately. Review the automatic check and download choices. **Undo channel change** restores the saved channel while keeping other edits. **Cancel** discards the whole preview. **Save changes** keeps the channel for future checks. If saving fails, the previous settings stay in effect.
2. Choose **Download update** to save the channel and get the displayed release. Watch the bytes received and, when the size is known, the percentage complete. **Automatic downloads** is a separate opt-in for scheduled checks. Scheduled downloads wait while you preview another channel. Starting a benchmark or backup interrupts a background download and Benchline checks again when idle. You can cancel a download or disable future downloads in **Settings → Updates**.
3. Choose **Update and Restart** when ready. **Later** keeps the current build, even if you quit and reopen Benchline. Return to **Settings → Updates** to finish. Switching channels discards the previous download selection. A restart requires the same version and channel you reviewed. If the offer changes, review it again. When other settings have unsaved edits, you can cancel or explicitly save them with the update action.

Benchline verifies the signed download, rechecks it before restart and verifies it on launch. If a trial fails, reopen the app to return to a working build. If a release is incompatible with your workspace, keep using the version that saved it. For a connection error, check your network and choose **Try again**. For a new Electron runtime, download the matching installer in **Updates** or from [GitHub Releases](https://github.com/AlexisSliwak/benchline/releases), then close Benchline and run it.

**Settings → Diagnostics** shows the last 250 local application events. Filter by event type, search by date or detail, or select **Problems only**. **Show context** adds up to two events before and after each match. **Copy shown** includes those events. **Copy matches** leaves them out. **Export log** saves the full log. Predefined event and error categories exclude command text, paths, environment and output. **System → Copy system details** copies a separate summary for support. Benchline sends no analytics or crash reports.

In **Help & shortcuts → Report a bug or suggest a feature**, choose **Review draft** and check for private information. **Keep for later** holds your text in memory until you close Benchline. Resume from Help, or choose **Cancel** in the editor to discard it. Recent diagnostic events are optional and must be selected again when you resume. If the events change after review, Benchline refreshes the draft and asks you to review it again. **Copy draft** keeps the review local. Opening a draft shares its contents with [GitHub Issues](https://github.com/AlexisSliwak/benchline/issues). You decide whether to submit it there.

## Build from source

Use the repository root, Node.js 22.12 or later, and npm. Node.js 24 was used for verification. A C compiler builds the native probe. Linux needs a desktop display and the libraries used by Electron, including GTK 3, NSS, ALSA, and GBM. Under WSL, use Linux Node.js and npm inside a distribution with GUI support. Install dependencies separately on each OS.

```bash
npm ci
npm start
```

The first build or launch may download Electron. The app opens directly into the task workspace. No web server, account, or database service is needed.

The build uses `cc` on Linux and macOS, and `cl` in a Windows developer environment. Set `CC` to select another compiler. Rebuild older native helpers for the current measurement protocol. Without a compiler or an existing probe, development runs retain wall time, exit status, and outputs. Packaging requires the native helper.

| Command | What it verifies or produces |
| --- | --- |
| `npm run typecheck` | TypeScript checks for the renderer and desktop code |
| `npm test` | Real command, validation, measurement, storage, and recovery tests |
| `npm run test:ui` | Isolated Electron workflows with Playwright, including run planning, saved rankings, sample navigation, chart hover, comparisons, process setup, variable insertion and cycling, editing beside a long shared input, binary input and output, restart, import, export, cancellation, keyboard search, and long charts with failed samples |
| `npm run test:standards` | Desktop preferences, update notices, failed starts, crash and draft recovery, session layout, backup cancellation and restoration, diagnostics and feedback |
| `npm run test:layout` | Workspace, task setup, sample inspector, and process editor checks at seven window sizes, reachable task, report and comparison controls in work areas from 720×540 with the sidebar open or collapsed, both process editor themes, crowded chart tooltips, and captures under `test-results/` |
| `npm run package` | Unpacked desktop app under `release/` |
| `npm run dist` | App folder, installer and checksums for the build system. Linux builds both DEB and RPM. |

Windows setup uses NSIS 3.09 or newer (`makensis`). Linux packaging uses `dpkg-deb` and `rpmbuild`. On x64 Linux with NSIS and a MinGW-w64 cross-compiler, `npm run dist -- --windows` also builds Windows x64. Set `CC_FOR_WINDOWS` if the compiler is named differently from `x86_64-w64-mingw32-gcc`. Installers target Windows and Linux x64.

See [release verification](docs/releases.md) for signing, checksums and exercising both channels with `npm run test:channels`. Read [project guidance](AGENTS.md) before changing the benchmark, storage or update contracts.
