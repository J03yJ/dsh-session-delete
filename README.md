# Session delete

Permanently delete one stored DeepSeek Harness conversation from the UI.

## Installation

Copy this directory to a stable location, then use **Plugins → Add plugin** in the target Desktop or Web profile and select the directory. A local directory install links the directory, so do not move or delete it afterwards. The target profile must include the Web or Desktop UI services this bundle uses.

From source:

```powershell
git clone https://github.com/J03yJ/dsh-session-delete.git "$env:USERPROFILE\dsh-plugins\dsh-session-delete"
```

Then add the cloned directory through **Plugins → Add plugin**.

## Supported DSH versions

`engines.dsh` declares `^0.2.2-rc.5 || ^0.3.0-rc.2`. The plugin was tested on DSH 0.2.2-rc.5 and 0.3.0-rc.2. Other versions, including DSH 0.4 and later, need an API compatibility check before widening the range.

## Where it appears

Open the conversation's **...** menu in the sidebar, or the **...** menu at the top of the conversation, and choose **Delete conversation** / **删除对话**. A confirmation dialog names the conversation and states that the deletion cannot be undone.

## What it removes

On confirmation the Host:

1. stops the conversation's running work (turn, subagents, background jobs, scheduled reminders) through the Workspace registry's stop-and-archive seam;
2. removes every stored Session-log generation for the conversation and its subagent descendants from the Session-persistence store;
3. removes the corresponding persisted projection checkpoints;
4. detaches the conversation from its Workspace and clears its pin and archive entries when it is no longer live.

Attachments are content-addressed and shared, so they are left in place. A conversation's derived search index reconciles the removed source on the next search.

## Limitations

- **A conversation still loaded by the current Host process keeps an in-memory Agent.** Its durable log is deleted immediately and it is archived so it cannot run or appear in the normal list, but the dormant in-memory copy is released only when DSH restarts. This is a Host limitation: the public APIs expose no per-Session Agent disposer.
- **Confirmation is always required.** There is no undo and no recycle bin.
- **Deletion is owner-only.** The browser route is served through the authenticated Connection Fetch channel.
- A session neither live nor stored in Session persistence is reported as not found.

## Removal

Disable or remove the bundle from **Plugins**. Deleting a bundle never restores a conversation that was already deleted.

## Implementation

- `index.js` registers `POST /api/session-delete` on the authenticated Connection Fetch channel.
- `delete-session.js` resolves targets, archives and stops work, removes artifacts and projection checkpoints, and cleans Workspace membership.
- `client.js` contributes the two context-menu actions and the root overlay confirmation dialog.

## License

This program is free software: you can redistribute it and/or modify it under
the terms of the GNU General Public License as published by the Free Software
Foundation, version 3 of the License.

This program is distributed in the hope that it will be useful, but WITHOUT
ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
FOR A PARTICULAR PURPOSE. See the GNU General Public License for more details.

You should have received a copy of the GNU General Public License along with
this program. If not, see <https://www.gnu.org/licenses/>.

See [LICENSE](LICENSE) for the complete license text.
