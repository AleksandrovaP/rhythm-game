-- Replace Spotify search URLs with verified direct links to the original studio recordings.
-- Unverified catalogue entries are intentionally left unchanged.
UPDATE public.songs
SET spotify_url = 'https://open.spotify.com/track/2v7ywbUzCgcVohHaKUcacV'
WHERE title = 'Like a Prayer' AND artist = 'Madonna';

UPDATE public.songs
SET spotify_url = 'https://open.spotify.com/track/3MjUtNVVq3C8Fn0MP3zhXa'
WHERE title = '…Baby One More Time' AND artist = 'Britney Spears';

UPDATE public.songs
SET spotify_url = 'https://open.spotify.com/track/4OSBTYWVwsQhGLF9NHvIbR'
WHERE title = 'Rolling in the Deep' AND artist = 'Adele';

UPDATE public.songs
SET spotify_url = 'https://open.spotify.com/track/66xHyI6ITToQPm7PdOzIyn'
WHERE title = 'Get Lucky' AND artist = 'Daft Punk feat. Pharrell Williams';
