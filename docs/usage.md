# User guide

See the [quick start](../README.md#quick-start) to install the extension. Open an ordinary YouTube watch page with captions, then open **YouTube Dictation** from Chrome's toolbar or Extensions menu.

## Subtitles

- Toggle the extension's subtitles in the Chrome popup or with **YD** next to YouTube's **CC** button.
- English is the default study language. Choose a different **Study track** in the popup. A **Second line** can use another available track or YouTube's caption translation when offered.
- A dotted underline marks estimated word timing. Turn off **Estimated timing** to highlight words only when reliable timings are available. Captions remain visible if word highlighting is unavailable.
- Use the popup's **Settings** to change appearance, subtitle delay, word highlighting, practice speed, answer comparison, and typing sounds. The popup and practice panel share locally saved settings.

Rest the pointer on the extension's primary caption to show **Replay line**, **Dictation**, **Typing Practice**, and the **Second line** toggle. Turning the second line back on restores your last language when available or selects the first available option. Use the Chrome popup to choose a specific language. The video pauses after a short dwell while you use the controls. Move away to continue if the extension paused the video. You can also **Tab** to the caption, then to a control, and activate it with **Enter** or **Space**. Starting practice here uses that caption.

Click or activate an English word to open its Simplified Chinese dictionary senses and the source caption. The senses come from an offline dictionary and may cover several meanings or a base form. Close the card with **Escape**, **Close**, or a click elsewhere. You can look up words with word highlighting turned off.

## Notion vocabulary

1. Create a Notion database. Its title column stores the word, regardless of the column name. Add a **Text** column named `Context` or `上下文`. To save timestamped video links, also add a **URL** column named `Source` or `来源`.
2. Create an [internal Notion integration](https://developers.notion.com/guides/authorization/overview#internal-connection-auth-flow-set-up) in the same workspace. Give it **Read content** and **Insert content** for saving and **Update content** for undo. In the original database, use **••• → Connections** to add the integration. Copy its token from the Notion developer portal.
3. In the extension popup, expand **Notion vocabulary**. Paste the database link and the token. Use **Test connection** to verify that the token can read the database and that the fields are set up. The test only checks read access and the database fields. Click **Save Notion settings** to apply the connection. Chrome may ask for access to `api.notion.com`. For a database with multiple data sources, use **Manage data sources → Copy data source ID** in Notion and paste that ID instead of the link.

Turn on **Enable Notion vocabulary** to show **Save to Notion** in the word card while watching or in Typing Practice. Turn on **Auto-save selected words** to save each selected word without a second click. A green check confirms the save. A red cross appears next to the message if the save fails or cannot be confirmed. If Notion cannot confirm a save, check the database before trying again. Turning off **Enable Notion vocabulary** stops manual and automatic saves and keeps your database link and token for next time.

After a successful save, click **Undo save** while the word card is open to move the newly created entry to Notion trash. You can save the word again from the same card once Notion confirms the undo. [Notion trash documentation](https://developers.notion.com/reference/trash-page)

## Practice

**Dictation** plays one line with the captions hidden, pauses, and focuses the answer field. The panel confirms how many opening words match. Press **Enter** to check the line. A passing answer plays the next line. **Reveal** shows the answer, along with the second subtitle line if enabled. **Resume dictation** in the popup returns to saved progress past the first line.

**Typing Practice** shows the original text and checks characters as you type. Correct a wrong character at the caret to continue. Matching ignores case, spaces, and punctuation. The next line starts when the text matches and the current line finishes. Toggle key, error, and completion tones with **Typing sounds**.

Click an English word in the Typing Practice line to see its offline Chinese senses, including words you've already typed. Close the card or press **Escape** to continue with your draft. You can also focus a word with **Tab** and open it with **Enter** or **Space**.

| Action                             | Shortcut                                                                    |
| ---------------------------------- | --------------------------------------------------------------------------- |
| Replay without clearing your draft | **↑** in the answer field                                                   |
| Replay outside the field           | **Control+Shift+R** on macOS, **Alt+R** elsewhere                           |
| Previous, next, or skip            | **P**, **N**, or **S** with **Control+Shift** on macOS or **Alt** elsewhere |
| Exit practice                      | **Escape**                                                                  |

Plain **Space** types normally in the field. Change the letter bindings under **Settings → Practice shortcuts** in the practice panel.

In normal and theater modes, the panel sits below the player and scrolls if needed. In YouTube fullscreen, it moves inside the player. **Light** and **Dark** change the popup and practice panel without changing video caption colors.

## When captions or timing look wrong

- If captions do not load, check that the video offers captions or **Show transcript**, then use **Retry** in the Chrome popup. Refresh YouTube after loading or rebuilding the extension.
- If only the second subtitle line fails to load, **Retry** reloads that line and keeps the current exercise and draft.
- When timed text is unavailable, the extension can use YouTube's transcript rows instead. Turning on YouTube's **CC** while watching can improve row boundaries or provide completed lines to practice when the transcript is unavailable. Videos with no accessible captions are not supported.
- If Typing Practice cuts a line in the wrong place, choose **Copy segmentation log** before moving on. It copies the video link, nearby captions, and expected and actual pause times, but never what you typed. Review the log before sharing, especially if the video is sensitive. The extension does not upload it.
