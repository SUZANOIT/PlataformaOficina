import { Router } from 'express';
import { AppMotoristaAuthController as A } from './appMotorista.auth.controller';
import { driverAuthMiddleware } from './appMotorista.scope';
import { AppMotoristaVeiculosController as V } from './appMotorista.veiculos';
import { AppMotoristaAdminController as ADM } from './appMotorista.admin';
import { AppMotoristaInspecoesController as I } from './appMotorista.inspecoes';
import { GestaoVeiculosAppController as GV, receberArquivo } from '../gestaoVeiculos/gestaoVeiculos.app';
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
appMotoristaRoutes.get('/veiculos/:id/manutencao', V.manutencao);

// Checklist pré-viagem (Fase 5)
appMotoristaRoutes.get('/checklist/modelo', I.modelo);
appMotoristaRoutes.post('/inspecoes', I.enviar);
appMotoristaRoutes.get('/inspecoes', I.listar);
appMotoristaRoutes.get('/inspecoes/:id', I.detalhe);

// Gestão de Veículos: abastecimentos e arquivos (fotos do checklist, comprovantes)
appMotoristaRoutes.get('/combustiveis', GV.combustiveis);
appMotoristaRoutes.post('/abastecimentos', GV.enviarAbastecimento);
appMotoristaRoutes.get('/abastecimentos', GV.listarAbastecimentos);
appMotoristaRoutes.get('/abastecimentos/:id', GV.detalheAbastecimento);
appMotoristaRoutes.put('/arquivos/:id', receberArquivo, GV.enviarArquivo);

// Administrador da oficina: escolhe o cliente cujas frotas vai ver
appMotoristaRoutes.get('/admin/clientes', ADM.clientes);
appMotoristaRoutes.put('/admin/cliente', ADM.selecionarCliente);

// Rotas inexistentes respondem 404 em JSON (não caem na página do sistema web)
appMotoristaRoutes.use((_req, res) => res.status(404).json({ error: 'Recurso não encontrado no App Motorista.' }));
