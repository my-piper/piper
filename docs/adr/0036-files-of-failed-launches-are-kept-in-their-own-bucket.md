# The files of a failed Launch are kept in their own bucket

Amends ADR 0025 (Launch storage roles) (#1097).

To find out why a Launch failed, one needs the media that went into its Nodes and came out of them. Storage expires all Launch files alike, on a rule set outside the app (#896), and that rule is short where media is large.

When a Launch fails, Piper copies its files to the bucket named by `FAILED_BUCKET_NAME` and points the Launch's records at the copies. Storage can then keep that bucket longer. Otherwise a failed Launch is like any other: same history, same retention, same UI.

- **Which Launches**: those that ended `error`, whatever the cause, and the Child Launches, at any depth, that this failure stopped. Not those a user stopped, and not `done` ones with a failed Node.
- **Which files**: every `artefacts` or `outputs` URL in `launches` (`launchRequest`, `inputs`, `outputs`, `archived`), `launchNodes` (`state`, `inputs`, `outputs`, `logs`) and `launchArtefacts`, uploaded inputs included. Assets and files at external providers keep their URLs. Error messages stay as written.
- **When**: the final archive of the Launch plans `keep_launch_files`, so no Node is still running. The job retries, and running it again copies only what is not relinked yet. A file that is gone keeps its URL.
- **Defaults**: a Node's file input archived as a reference to a pipeline default becomes an input of its own, since the snapshot is shared with other Launches (ADR 0027).
- **Expiry stays outside the app**: Piper sets no TTL on any bucket and deletes no copy. Unset, `FAILED_BUCKET_NAME` turns this off.

We considered moving the files. Their URLs contain the bucket, and Projects, Deploys, other Launches, parent Launches and API callers may hold them: a move would break those links to save a duplicate that expires soon anyway. We considered a longer rule for all files, which needs no code but also keeps the media of every successful Launch.

## Consequences

- The bucket must exist, allow public reads and let Piper's storage user read and write before the variable is set. Until then the jobs fail and report it, as they do on a worker started without the variable.
- A failed Launch's files are stored twice until the originals expire.
- Launch history shorter than the bucket's rule leaves copies whose Launch is gone.
- An output rendered after the job has run keeps its normal expiry, and a value archived only as its size (over 1 MB) has no URL to update.
- The canvas's pipeline itself, read from the shared snapshot, still names a default file by its original URL, and so does a text or JSON input of the Launch left at a default that holds one.
- A Launch whose job could not be planned, because the queue stayed down through every retry of its archive, keeps its files for their normal time. We accept this rather than record a pending copy on each Launch.
