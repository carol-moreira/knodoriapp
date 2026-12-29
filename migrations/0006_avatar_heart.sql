-- Avatar pronto "cherry" saiu do app: quem o usava passa para "heart".
UPDATE users SET avatar_url = 'heart' WHERE avatar_url = 'cherry';
