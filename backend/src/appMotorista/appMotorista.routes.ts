import { Router } from 'express';
import { AppMotoristaAuthController as A } from './appMotorista.auth.controller';
import { driverAuthMiddleware } from './appMotorista.scope';
import { AppMotoristaVeiculosController as V } from './appMotorista.veiculos';
import { limitarPorCpf, limitarPorIp, normalizarCpfNoCorpo } from './appMotorista.rateLimit';

/**
 * API do App Motorista — montada em /app-motorista.
 * Rotas /auth/* são públicas (com limite de tentativas); as demais exigem token de motorista.
 */
export const appMotoristaRoutes = Router();

appMotoristaRoutes.post('/auth/login', normalizarCpfNoCorpo, limitarPorCpf, A.login);
appMotoristaRoutes.post('/auth/definir-senha', limitarPorIp, A.definirSenha);
appMotoristaRoutes.post('/auth/refresh', limitarPorIp, A.refresh);
appMotoristaRoutes.post('/auth/recuperar-senha', normalizarCpfNoCorpo, limitarPorCpf, A.recuperarSenha);

appMotoristaRoutes.use(driverAuthMiddleware);
appMotoristaRoutes.post('/auth/logout', A.logout);
appMotoristaRoutes.get('/me', A.me);
appMotoristaRoutes.post('/conta/senha', A.alterarSenha);

// Caminhões vinculados ao motorista pelo gestor
appMotoristaRoutes.get('/veiculos', V.listar);
appMotoristaRoutes.get('/veiculos/:id', V.detalhe);

// Rotas inexistentes respondem 404 em JSON (não caem na página do sistema web)
appMotoristaRoutes.use((_req, res) => res.status(404).json({ error: 'Recurso não encontrado no App Motorista.' }));
