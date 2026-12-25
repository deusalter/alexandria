# When you do nothing, the app does nothing

What begins again by itself, and what ends it. Whoever adds a timer, a watcher or a stream adds it here. These checks hold it:
`ui-still` (every place left alone), `ui-still-themes` (the other themes), `ui-still-waiting` (something left open or half
done), `ui-graph-rest-a` and `-b` (the graphs), `server-still` (two whole days of the server)
and `ui-comes-back-a` and `-b` (round all places again and again: nothing is left behind).

## The window

| What | How often | When it stops |
| --- | --- | --- |
| The five graphs (`graphs/rest.js`) | every picture | 20 seconds after you last moved, and at once when the window is hidden |
| Pixelfield's pictures that come and go | 12 a second | when the picture is there |
| The name on the veil of the Graph | every picture | when the drawing is there |
| What another program wrote, while your hands are on something (`live.js`) | not at all | it waits for you to do something, and looks when you have been still for a second |
| A file that needs a look, while you write (`check.js`) | not at all | the same, after two seconds |
| A note changed elsewhere while words in it are selected (`mind/note.js`), a menu left open when a book you are adding has come (`adding.js`) | not at all | the same |
| A question beside your paragraph that you have not seen yet (`desk/near.js`) | not at all | it waits until you are back in the window, or move the page |
| The next passage, while you have one open (`desk/near.js`) | not at all | it waits until you close the one that is open |
| The cursor where you write (`caret.js`) | twice a second | five seconds after you last did something: then it stands |
| Marks of work under way (Ask, a backup, an export, a draft or a source being read) | every picture | when the work is done |
| The stream of changes (`live.js`) | open all day, silent | when the window closes |
| A second stream while an archive is read for the first time (`archive.js`) | with every book read | with the first change after the reading is done |

Whatever must wait for you uses `afterYou` (`js/bus.js`), never a timer that looks again.

## The server

| What | How often | When it stops |
| --- | --- | --- |
| Whether your files are due to be checked (`check/index.mjs`) | every 30 minutes | never; it looks at a time, and reads your files once a week |
| Whether a backup is due (`export/backup.mjs`) | every hour | never; it looks at a time |
| Whether the day is kept already (`history/engine.mjs`) | every hour | never; it writes one file a day |
| Discoveries (`connections/scheduler.mjs`) | every minute while an agent is asked, else every 15 minutes | when they are off or only when you ask |
| That this app is open (`sync/engine.mjs`) | when you write, at most every half hour | when you write nothing |
| Watching the archive and your notes | when a file changes | not needed: the system tells |
| What is being added (`routes/import.mjs`) | every 25 seconds to a window that listens | when nothing is left to add |

The desktop app adds no timer of its own that goes on.
