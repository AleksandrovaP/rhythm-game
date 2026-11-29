UPDATE public.songs
SET spotify_url = CASE
  WHEN title = 'Обичам те дотук' AND artist = 'ФСБ'
    THEN 'https://open.spotify.com/album/2ikWgbYRITWSEeVU6fepgC'
  WHEN title = 'Моя страна, моя България' AND artist = 'Емил Димитров'
    THEN 'https://open.spotify.com/track/7ggcm8LdZ4ybOE7WnztAaz'
  ELSE spotify_url
END
WHERE (title = 'Обичам те дотук' AND artist = 'ФСБ')
   OR (title = 'Моя страна, моя България' AND artist = 'Емил Димитров');