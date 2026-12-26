-- O endereço antigo dos ícones de conquista responde 404 em jogos novos.
-- Só troca o que começa com o endereço antigo; caminhos locais ficam como estão.
UPDATE achievements SET icon = 'https://shared.fastly.steamstatic.com/community_assets/images/apps/'
  || substr(icon, length('https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/apps/') + 1)
WHERE instr(icon, 'https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/apps/') = 1;

UPDATE achievements SET icon = 'https://shared.fastly.steamstatic.com/community_assets/images/apps/'
  || substr(icon, length('https://steamcdn-a.akamaihd.net/steamcommunity/public/images/apps/') + 1)
WHERE instr(icon, 'https://steamcdn-a.akamaihd.net/steamcommunity/public/images/apps/') = 1;

UPDATE achievements SET icon_gray = 'https://shared.fastly.steamstatic.com/community_assets/images/apps/'
  || substr(icon_gray, length('https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/apps/') + 1)
WHERE instr(icon_gray, 'https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/apps/') = 1;

UPDATE achievements SET icon_gray = 'https://shared.fastly.steamstatic.com/community_assets/images/apps/'
  || substr(icon_gray, length('https://steamcdn-a.akamaihd.net/steamcommunity/public/images/apps/') + 1)
WHERE instr(icon_gray, 'https://steamcdn-a.akamaihd.net/steamcommunity/public/images/apps/') = 1;
