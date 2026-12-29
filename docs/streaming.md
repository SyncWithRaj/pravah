# Video streaming

Upload a short MP4 as STREAMER or ADMIN. The original becomes available before all FFmpeg workers finish. Open **Video streaming**, choose the video and wait for the master playlist. A completed rendition alone is insufficient. The number of available profiles depends on the input.

Core checks ownership and returns a signed master URL from `GET /download/:fileId/hls`. An edge verifies expiry, version and path, caches raw content, then rewrites links in playlists with per-path signatures. A stale link may fail after one hour. Reload the player to obtain a fresh URL. Keep signed links private and exclude query strings from logs.

**Load stream** uses HLS.js or native HLS. Check playback time, quality choices and segment transfers. An autoplay restriction may require a click. For a reproducible test, `make test-live` reads every returned variant, validates the first MPEG-TS segment, warms the master, a child and a segment, then checks that all three miss after an admin purge.

Deleting the owned file also removes its origin HLS prefix. Cache invalidation cannot clear already downloaded client bytes. Wait for active transcodes to finish before cleanup.
