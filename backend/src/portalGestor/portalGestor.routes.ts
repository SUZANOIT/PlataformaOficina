import { Router } from 'express';
import { PortalGestorController as C } from './portalGestor.controller';
import { requirePortalUser } from './portalGestor.scope';
import { ManutencaoPortalController as M } from '../manutencao/manutencao.controller';
import { GestaoVeiculosPortalController as GV } from '../gestaoVeiculos/gestaoVeiculos.portal';
import { ChecklistPortalController as CK } from '../checklist/checklist.portal.controller';
import { AppMotoristaPortalController as AM } from '../appMotorista/appMotorista.portal.controller';

/**
 * Portal do Gestor de Frota — montado em /portal-gestor com authMiddleware.
 * Todas as rotas exigem usuário do portal; o escopo (oficina + cliente PJ) é
 * resolvido no authMiddleware e aplicado em cada consulta do controller.
 */
export const portalGestorRoutes = Router();

portalGestorRoutes.use(requirePortalUser);

portalGestorRoutes.get('/dashboard', C.dashboard);
portalGestorRoutes.get('/dashboard/gastos-veiculos', C.vehicleSpend);

portalGestorRoutes.get('/empresa', C.getEmpresa);
portalGestorRoutes.put('/empresa', C.updateEmpresa);

portalGestorRoutes.get('/veiculos', C.listVehicles);
portalGestorRoutes.post('/veiculos', C.createVehicle);
portalGestorRoutes.get('/veiculos/:id', C.getVehicle);
portalGestorRoutes.put('/veiculos/:id', C.updateVehicle);
portalGestorRoutes.delete('/veiculos/:id', C.deleteVehicle);
portalGestorRoutes.put('/veiculos/:id/status', C.updateVehicleStatus);

portalGestorRoutes.get('/orcamentos', C.listQuotes);
portalGestorRoutes.get('/orcamentos/:id', C.getQuote);
portalGestorRoutes.post('/orcamentos/:id/aprovar', C.approveQuote);
portalGestorRoutes.post('/orcamentos/:id/recusar', C.rejectQuote);

portalGestorRoutes.get('/ordens-servico', C.listServiceOrders);
portalGestorRoutes.get('/manutencoes', C.listMaintenance);

portalGestorRoutes.get('/documentos', C.listDocuments);
portalGestorRoutes.get('/documentos/os/:id/download', C.downloadOsDocument);
portalGestorRoutes.get('/documentos/financeiro/:id/download', C.downloadFinancialDocument);

portalGestorRoutes.get('/financeiro', C.financial);
portalGestorRoutes.get('/boletos', C.listBoletos);
portalGestorRoutes.get('/parcelamentos', C.listParcelamentos);
portalGestorRoutes.get('/parcelamentos/:id/parcelas/:parcelaId/boleto', C.downloadParcelamentoBoleto);

portalGestorRoutes.get('/motoristas', C.listDrivers);
portalGestorRoutes.post('/motoristas', C.createDriver);
portalGestorRoutes.put('/motoristas/:id', C.updateDriver);
portalGestorRoutes.delete('/motoristas/:id', C.deleteDriver);

// Acesso do motorista ao App Motorista
portalGestorRoutes.get('/motoristas/:id/acesso-app', AM.getAcesso);
portalGestorRoutes.post('/motoristas/:id/acesso-app', AM.gerarAcesso);
portalGestorRoutes.put('/motoristas/:id/acesso-app/status', AM.setStatus);

// Manutenção: solicitação de orçamento -> orçamento da oficina -> OS
portalGestorRoutes.get('/solicitacoes', M.listar);
portalGestorRoutes.post('/solicitacoes', M.criar);
portalGestorRoutes.get('/solicitacoes/:id', M.detalhe);
portalGestorRoutes.post('/solicitacoes/:id/ordem-servico', M.gerarOs);

// Gestão de Checklist: o cliente configura o checklist do App Motorista (versionado, exclusão lógica)
portalGestorRoutes.get('/checklist', CK.configuracao);
portalGestorRoutes.post('/checklist/personalizar', CK.personalizar);
portalGestorRoutes.post('/checklist/categorias', CK.criarCategoria);
portalGestorRoutes.put('/checklist/categorias/:id', CK.atualizarCategoria);
portalGestorRoutes.delete('/checklist/categorias/:id', CK.excluirCategoria);
portalGestorRoutes.post('/checklist/itens', CK.criarItem);
portalGestorRoutes.put('/checklist/itens/:id', CK.atualizarItem);
portalGestorRoutes.delete('/checklist/itens/:id', CK.excluirItem);
portalGestorRoutes.get('/checklist/versoes', CK.versoes);
portalGestorRoutes.get('/checklist/versoes/:versao', CK.versao);

// Notificações do gestor
portalGestorRoutes.get('/notificacoes', M.notificacoes);
portalGestorRoutes.post('/notificacoes/lidas', M.marcarTodas);
portalGestorRoutes.post('/notificacoes/:id/lida', M.marcarLida);

// Gestão de Veículos: checklists, abastecimentos e histórico enviados pelo App Motorista (somente leitura)
portalGestorRoutes.get('/gestao-veiculos/veiculos', GV.veiculos);
portalGestorRoutes.get('/gestao-veiculos/veiculos/:id', GV.veiculo);
portalGestorRoutes.get('/gestao-veiculos/veiculos/:id/manutencao', GV.manutencao);
portalGestorRoutes.get('/gestao-veiculos/motoristas', GV.motoristas);
portalGestorRoutes.get('/gestao-veiculos/combustiveis', GV.combustiveis);
portalGestorRoutes.get('/gestao-veiculos/combustivel/dashboard', GV.dashboardCombustivel);
portalGestorRoutes.get('/gestao-veiculos/checklists', GV.checklists);
portalGestorRoutes.get('/gestao-veiculos/checklists/:id', GV.checklist);
portalGestorRoutes.get('/gestao-veiculos/abastecimentos', GV.abastecimentos);
portalGestorRoutes.get('/gestao-veiculos/abastecimentos/:id', GV.abastecimento);
portalGestorRoutes.get('/gestao-veiculos/ocorrencias/:id', GV.ocorrencia);
portalGestorRoutes.get('/gestao-veiculos/historico', GV.historico);
portalGestorRoutes.get('/gestao-veiculos/arquivos/:id/conteudo', GV.arquivo);

portalGestorRoutes.get('/meu-acesso', C.myAccess);
portalGestorRoutes.post('/meu-acesso/senha', C.changePassword);

// Rotas inexistentes do portal respondem 404 em JSON (não caem na página do app)
portalGestorRoutes.use((_req, res) => res.status(404).json({ error: 'Recurso não encontrado no Portal do Gestor de Frota.' }));
