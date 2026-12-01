import { Fragment, useState, useEffect } from 'react';
import { PlatformQuotesDrill, statusBadgeClasses } from '../components/platforms/PlatformQuotesDrill';
import { QUOTE_STATUS_OPTIONS } from '../utils/constants';
import { Plus, Edit, Trash2, X, Search, Building, MapPin, Loader2, AlertCircle, History, ChevronRight } from 'lucide-react';
import { toast } from 'sonner';
import { platformService } from '../services/platformService';
import { useBreadcrumbs } from '../context/BreadcrumbContext';
import { handleApiError } from '../utils/toast.helper';
import { ModalFooterActions } from '../components/ui/ModalFooterActions';
import { api } from '../services/api';

export function Platforms() {
  useBreadcrumbs([{ label: 'Plataformas de Gestão' }]);

  const [platforms, setPlatforms] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('TODOS');
  // Status do orçamento: filtra os indicadores e o drill das plataformas
  const [quoteStatusFilter, setQuoteStatusFilter] = useState('TODOS');
  // Plataforma aberta no drill (lista de orçamentos)
  const [expandedId, setExpandedId] = useState<string | null>(null);
  
  // Pagination
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  // Loaders
  const [isLoadingList, setIsLoadingList] = useState(false);
  const [isLoadingCNPJ, setIsLoadingCNPJ] = useState(false);
  const [isLoadingCEP, setIsLoadingCEP] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedPlatform, setSelectedPlatform] = useState<any>(null);

  // Form Fields
  const [razaoSocial, setRazaoSocial] = useState('');
  const [nomeFantasia, setNomeFantasia] = useState('');
  const [cnpj, setCnpj] = useState('');
  const [telefone, setTelefone] = useState('');
  const [email, setEmail] = useState('');
  const [responsavel, setResponsavel] = useState('');
  const [status, setStatus] = useState<'ATIVO' | 'INATIVO'>('ATIVO');
  const [observacoes, setObservacoes] = useState('');
  const [endereco, setEndereco] = useState('');
  const [cidade, setCidade] = useState('');
  const [estado, setEstado] = useState('');
  const [cep, setCep] = useState('');
  // Cliente vinculado: no orçamento, escolher esta plataforma já identifica o cliente
  const [clienteId, setClienteId] = useState('');
  const [clientOptions, setClientOptions] = useState<{ id: string; nome: string; cnpj?: string | null }[]>([]);

  // Valores Contratuais
  const [valorBaseGuincho, setValorBaseGuincho] = useState<number>(0);
  const [valorKmGuincho, setValorKmGuincho] = useState<number>(0);
  const [valorHoraParadaGuincho, setValorHoraParadaGuincho] = useState<number>(0);
  const [valorServicoMecanico, setValorServicoMecanico] = useState<number>(0);
  const [valorDeslocamento, setValorDeslocamento] = useState<number>(0);
  const [valorHoraTecnica, setValorHoraTecnica] = useState<number>(0);
  const [valorHoraEspecializada, setValorHoraEspecializada] = useState<number>(0);

  // Estados de Histórico
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [historyList, setHistoryList] = useState<any[]>([]);
  const [historyPlatform, setHistoryPlatform] = useState<any>(null);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);

  useEffect(() => {
    if (!isModalOpen || clientOptions.length > 0) return;
    api.get('/registry/clients')
      .then((res) => setClientOptions(
        [...(res.data || [])].sort((a: { nome?: string }, b: { nome?: string }) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'))
      ))
      .catch(() => toast.error('Não foi possível carregar os clientes.'));
  }, [isModalOpen, clientOptions.length]);

  const fetchPlatforms = async () => {
    setIsLoadingList(true);
    try {
      const res = await platformService.list({
        search: searchTerm,
        status: statusFilter,
        quoteStatus: quoteStatusFilter,
        page,
        limit: 10
      });
      setPlatforms(res.data || []);
      setSummary(res.summary || null);
      setTotalPages(res.totalPages || 1);
      setTotal(res.total || 0);
    } catch (error) {
      console.error('Error fetching platforms:', error);
      toast.error('Erro ao carregar plataformas de gestão.');
    } finally {
      setIsLoadingList(false);
    }
  };

  useEffect(() => {
    fetchPlatforms();
  }, [searchTerm, statusFilter, quoteStatusFilter, page]);

  const handleOpenCreateModal = () => {
    setSelectedPlatform(null);
    setRazaoSocial('');
    setNomeFantasia('');
    setCnpj('');
    setTelefone('');
    setEmail('');
    setResponsavel('');
    setStatus('ATIVO');
    setObservacoes('');
    setClienteId('');
    setEndereco('');
    setCidade('');
    setEstado('');
    setCep('');
    
    // Limpar Valores Contratuais
    setValorBaseGuincho(0);
    setValorKmGuincho(0);
    setValorHoraParadaGuincho(0);
    setValorServicoMecanico(0);
    setValorDeslocamento(0);
    setValorHoraTecnica(0);
    setValorHoraEspecializada(0);

    setIsModalOpen(true);
  };

  const handleOpenEditModal = (platform: any) => {
    setSelectedPlatform(platform);
    setRazaoSocial(platform.razaoSocial || '');
    setNomeFantasia(platform.nomeFantasia || '');
    setCnpj(platform.cnpj || '');
    setTelefone(platform.telefone || '');
    setEmail(platform.email || '');
    setResponsavel(platform.responsavel || '');
    setStatus(platform.status || 'ATIVO');
    setObservacoes(platform.observacoes || '');
    setClienteId(platform.clienteId || '');
    setEndereco(platform.endereco || '');
    setCidade(platform.cidade || '');
    setEstado(platform.estado || '');
    setCep(platform.cep || '');

    // Preencher Valores Contratuais
    setValorBaseGuincho(platform.valorBaseGuincho || 0);
    setValorKmGuincho(platform.valorKmGuincho || 0);
    setValorHoraParadaGuincho(platform.valorHoraParadaGuincho || 0);
    setValorServicoMecanico(platform.valorServicoMecanico || 0);
    setValorDeslocamento(platform.valorDeslocamento || 0);
    setValorHoraTecnica(platform.valorHoraTecnica || 0);
    setValorHoraEspecializada(platform.valorHoraEspecializada || 0);

    setIsModalOpen(true);
  };

  const handleOpenHistoryModal = async (platform: any) => {
    setHistoryPlatform(platform);
    setIsLoadingHistory(true);
    setIsHistoryModalOpen(true);
    try {
      const res = await platformService.getHistory(platform.id);
      setHistoryList(res || []);
    } catch (error) {
      console.error('Error fetching platform history:', error);
      toast.error('Erro ao buscar o histórico de alterações.');
    } finally {
      setIsLoadingHistory(false);
    }
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
    setSelectedPlatform(null);
  };

  const handleCNPJLookup = async () => {
    const cleaned = cnpj.replace(/\D/g, '');
    if (cleaned.length !== 14) {
      toast.error('Informe um CNPJ válido com 14 dígitos para consulta.');
      return;
    }

    setIsLoadingCNPJ(true);
    try {
      const token = localStorage.getItem('token');
      const response = await fetch(`/api/cnpj/${cleaned}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        const data = await response.json();
        if (data.status === 'ERROR') {
          toast.error(data.message || 'CNPJ não localizado na base da Receita Federal.');
        } else {
          setRazaoSocial(data.nome || '');
          setNomeFantasia(data.fantasia || data.nome || '');
          setEmail(data.email || '');
          setTelefone(data.telefone || '');
          setCep(data.cep || '');
          
          const street = [data.logradouro, data.numero, data.complemento].filter(Boolean).join(', ');
          const district = data.bairro ? ` - ${data.bairro}` : '';
          setEndereco(street + district);
          
          setCidade(data.municipio || '');
          setEstado(data.uf || '');
          toast.success('CNPJ localizado! Dados cadastrais importados com sucesso.');
        }
      } else {
        toast.error('Erro ao conectar ao serviço de busca de CNPJ.');
      }
    } catch (error) {
      console.error('CNPJ lookup error:', error);
      toast.error('Erro na consulta automática do CNPJ.');
    } finally {
      setIsLoadingCNPJ(false);
    }
  };

  const handleCEPLookup = async (cepVal: string) => {
    const cleaned = cepVal.replace(/\D/g, '');
    if (cleaned.length !== 8) return;

    setIsLoadingCEP(true);
    try {
      const response = await fetch(`https://viacep.com.br/ws/${cleaned}/json/`);
      if (response.ok) {
        const data = await response.json();
        if (data.erro) {
          toast.error('CEP não localizado.');
        } else {
          const formattedAddress = [data.logradouro, data.bairro].filter(Boolean).join(', ');
          setEndereco(formattedAddress);
          setCidade(data.localidade || '');
          setEstado(data.uf || '');
          toast.success('Endereço autocompletado via CEP!');
        }
      }
    } catch (error) {
      console.error('CEP lookup error:', error);
    } finally {
      setIsLoadingCEP(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!razaoSocial || !nomeFantasia || !cnpj || !telefone || !email) {
      toast.error('Por favor, preencha todos os campos obrigatórios.');
      return;
    }

    if (isSaving) return;
    setIsSaving(true);

    const payload = {
      razaoSocial,
      nomeFantasia,
      cnpj,
      telefone,
      email,
      responsavel,
      status,
      observacoes,
      endereco,
      cidade,
      estado,
      cep,
      valorBaseGuincho,
      valorKmGuincho,
      valorHoraParadaGuincho,
      valorServicoMecanico,
      valorDeslocamento,
      valorHoraTecnica,
      valorHoraEspecializada,
      // Cadastro novo sem cliente: o backend vincula pelo CNPJ. Edição sem cliente: desvincula.
      clienteId: clienteId || (selectedPlatform ? null : undefined),
    };

    try {
      if (selectedPlatform) {
        await platformService.update(selectedPlatform.id, payload);
        toast.success('Plataforma de gestão atualizada com sucesso!');
      } else {
        await platformService.create(payload);
        toast.success('Plataforma de gestão cadastrada com sucesso!');
      }
      handleCloseModal();
      fetchPlatforms();
    } catch (error: any) {
      console.error('Error saving platform:', error);
      handleApiError(error, 'Erro ao salvar os dados da plataforma.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (id: string, name: string) => {
    if (!window.confirm(`Tem certeza que deseja excluir a plataforma "${name}"?`)) {
      return;
    }

    try {
      await platformService.delete(id);
      toast.success('Plataforma excluída com sucesso!');
      fetchPlatforms();
    } catch (error: any) {
      console.error('Error deleting platform:', error);
      toast.error('Erro ao excluir plataforma. Verifique se existem orçamentos vinculados.');
    }
  };

  // CNPJ Format Mask
  const handleCNPJChange = (value: string) => {
    const rawValue = value.replace(/\D/g, '');
    let masked = rawValue;
    if (rawValue.length > 2) masked = rawValue.substring(0, 2) + '.' + rawValue.substring(2);
    if (rawValue.length > 5) masked = masked.substring(0, 6) + '.' + rawValue.substring(5);
    if (rawValue.length > 8) masked = masked.substring(0, 10) + '/' + rawValue.substring(8);
    if (rawValue.length > 12) masked = masked.substring(0, 15) + '-' + rawValue.substring(12, 14);
    setCnpj(masked.substring(0, 18));
  };

  // Telefone Format Mask
  const handlePhoneChange = (value: string) => {
    const rawValue = value.replace(/\D/g, '');
    let masked = rawValue;
    if (rawValue.length > 0) masked = '(' + rawValue;
    if (rawValue.length > 2) masked = masked.substring(0, 3) + ') ' + rawValue.substring(2);
    if (rawValue.length > 7) {
      if (rawValue.length === 11) {
        masked = masked.substring(0, 10) + '-' + rawValue.substring(7);
      } else {
        masked = masked.substring(0, 9) + '-' + rawValue.substring(6);
      }
    }
    setTelefone(masked.substring(0, 15));
  };

  // CEP Format Mask
  const handleCEPChange = (value: string) => {
    const rawValue = value.replace(/\D/g, '');
    let masked = rawValue;
    if (rawValue.length > 5) masked = rawValue.substring(0, 5) + '-' + rawValue.substring(5, 8);
    setCep(masked.substring(0, 9));
    if (rawValue.length === 8) {
      handleCEPLookup(rawValue);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Header Panel */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 bg-card border border-border rounded-xl p-6 shadow-xs">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <Building className="h-6 w-6 text-primary" />
            Cadastro de Plataformas de Gestão
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            Cadastre e gerencie as plataformas externas de frotas e integração utilizadas pelos seus clientes.
          </p>
        </div>
        <button
          onClick={handleOpenCreateModal}
          className="flex items-center justify-center gap-2 bg-primary hover:bg-primary/95 text-primary-foreground px-4 py-2.5 rounded-lg font-medium transition-colors shadow-sm text-sm"
        >
          <Plus className="h-4 w-4" />
          Cadastrar Plataforma
        </button>
      </div>

      {/* Summary Cards */}
      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
          <div className="bg-card border border-border rounded-xl p-4 shadow-xs flex flex-col justify-center">
            <span className="text-muted-foreground text-xs font-semibold uppercase tracking-wider mb-1">Orçamentos</span>
            <span className="text-2xl font-bold text-foreground">{summary.totalQuotesCount}</span>
          </div>
          <div className="bg-card border border-border rounded-xl p-4 shadow-xs flex flex-col justify-center">
            <span className="text-muted-foreground text-xs font-semibold uppercase tracking-wider mb-1">Valor em Orçamentos</span>
            <span className="text-2xl font-bold text-foreground">
              {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(summary.totalValue)}
            </span>
          </div>
          <div className="bg-card border border-border rounded-xl p-4 shadow-xs flex flex-col justify-center">
            <span className="text-muted-foreground text-xs font-semibold uppercase tracking-wider mb-1">Orçamentos Pagos</span>
            <span className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">{summary.paidQuotesCount}</span>
          </div>
          <div className="bg-card border border-border rounded-xl p-4 shadow-xs flex flex-col justify-center">
            <span className="text-muted-foreground text-xs font-semibold uppercase tracking-wider mb-1">Valor Pago</span>
            <span className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
              {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(summary.paidValue)}
            </span>
          </div>
          <div className="bg-card border border-border rounded-xl p-4 shadow-xs flex flex-col justify-center">
            <span className="text-muted-foreground text-xs font-semibold uppercase tracking-wider mb-1">Valor em Aberto</span>
            <span className="text-2xl font-bold text-amber-600 dark:text-amber-400">
              {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(summary.openValue)}
            </span>
          </div>
        </div>
      )}

      {/* Filters Area */}
      <div className="flex flex-col lg:flex-row gap-4 items-center bg-card border border-border rounded-xl p-4 shadow-2xs">
        <div className="relative flex-1 w-full">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            type="text"
            placeholder="Buscar por Nome Fantasia, Razão Social ou CNPJ..."
            value={searchTerm}
            onChange={(e) => { setSearchTerm(e.target.value); setPage(1); }}
            className="w-full bg-background border border-border rounded-lg pl-10 pr-4 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary focus:border-primary transition-all"
          />
        </div>
        <div className="w-full lg:w-48">
          <select
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
            className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary transition-all"
          >
            <option value="TODOS">Todos os Status</option>
            <option value="ATIVO">Ativas</option>
            <option value="INATIVO">Inativas</option>
          </select>
        </div>
        <div className="w-full lg:w-60">
          <select
            aria-label="Status do orçamento"
            value={quoteStatusFilter}
            onChange={(e) => { setQuoteStatusFilter(e.target.value); setPage(1); }}
            className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary transition-all"
          >
            <option value="TODOS">Todos os status do orçamento</option>
            {QUOTE_STATUS_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
      </div>

      {/* Listing Grid / Table */}
      <div className="bg-card border border-border rounded-xl shadow-xs overflow-hidden">
        {isLoadingList ? (
          <div className="flex flex-col items-center justify-center py-20 gap-3">
            <Loader2 className="h-8 w-8 text-primary animate-spin" />
            <span className="text-muted-foreground text-sm font-medium">Buscando registros de plataformas...</span>
          </div>
        ) : platforms.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 px-4 text-center">
            <div className="h-12 w-12 rounded-full bg-secondary flex items-center justify-center text-muted-foreground mb-4">
              <Building className="h-6 w-6" />
            </div>
            <h3 className="font-semibold text-lg text-foreground">Nenhuma plataforma cadastrada</h3>
            <p className="text-muted-foreground text-sm max-w-sm mt-1">
              {searchTerm || statusFilter !== 'TODOS' 
                ? 'Nenhum resultado corresponde aos filtros de busca aplicados.' 
                : 'Cadastre a primeira plataforma de frotas externa para poder selecioná-la nos orçamentos.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-muted-foreground font-semibold text-xs uppercase tracking-wider">
                  <th className="px-6 py-4">Plataforma</th>
                  <th className="px-6 py-4">Orçamentos</th>
                  <th className="px-6 py-4">Valor Total</th>
                  <th className="px-6 py-4">Pagos</th>
                  <th className="px-6 py-4">Valor Pago</th>
                  <th className="px-6 py-4">Status</th>
                  <th className="px-6 py-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border text-sm">
                {platforms.map((platform) => (
                  <Fragment key={platform.id}>
                  <tr className={`hover:bg-muted/10 transition-colors group ${expandedId === platform.id ? 'bg-muted/10' : ''}`}>
                    <td className="px-6 py-4.5">
                      <button
                        type="button"
                        onClick={() => setExpandedId(expandedId === platform.id ? null : platform.id)}
                        aria-expanded={expandedId === platform.id}
                        title="Ver os orçamentos desta plataforma"
                        className="flex items-start gap-2 text-left"
                      >
                        <ChevronRight className={`mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform ${expandedId === platform.id ? 'rotate-90' : ''}`} />
                        <span>
                          <span className="block font-medium text-foreground hover:text-primary">{platform.nomeFantasia}</span>
                          {platform.cliente && <span className="block text-xs text-muted-foreground">Cliente: {platform.cliente.nome}</span>}
                          <span className="block text-xs text-muted-foreground font-normal mt-0.5">{platform.cnpj}</span>
                        </span>
                      </button>
                    </td>
                    <td className="px-6 py-4.5">
                      <div className="font-medium text-foreground">{platform.stats?.totalQuotesCount || 0}</div>
                      {/* Status dos orçamentos da plataforma */}
                      {platform.porStatus?.length > 0 && (
                        <div className="mt-1 flex max-w-[14rem] flex-wrap gap-1">
                          {platform.porStatus.slice(0, 4).map((s: any) => (
                            <span key={s.status} title={`${s.status}: ${s.quantidade}`} className={`rounded-full border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${statusBadgeClasses(s.status)}`}>
                              {s.status} {s.quantidade}
                            </span>
                          ))}
                          {platform.porStatus.length > 4 && <span className="text-[10px] text-muted-foreground">+{platform.porStatus.length - 4}</span>}
                        </div>
                      )}
                    </td>
                    <td className="px-6 py-4.5 font-medium text-foreground">
                      {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(platform.stats?.totalValue || 0)}
                    </td>
                    <td className="px-6 py-4.5">
                      <div className="font-medium text-emerald-600 dark:text-emerald-400">{platform.stats?.paidQuotesCount || 0}</div>
                    </td>
                    <td className="px-6 py-4.5 font-medium text-emerald-600 dark:text-emerald-400">
                      {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(platform.stats?.paidValue || 0)}
                    </td>
                    <td className="px-6 py-4.5">
                      <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.75 rounded-full text-xs font-semibold ${
                        platform.status === 'ATIVO' 
                          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' 
                          : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                      }`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${platform.status === 'ATIVO' ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                        {platform.status}
                      </span>
                    </td>
                    <td className="px-6 py-4.5 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          onClick={() => handleOpenEditModal(platform)}
                          title="Editar plataforma"
                          className="p-1.5 rounded-lg hover:bg-secondary text-muted-foreground hover:text-foreground transition-all"
                        >
                          <Edit className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => handleOpenHistoryModal(platform)}
                          title="Histórico de Contrato"
                          className="p-1.5 rounded-lg hover:bg-secondary text-muted-foreground hover:text-foreground transition-all"
                        >
                          <History className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => handleDelete(platform.id, platform.nomeFantasia)}
                          title="Excluir plataforma"
                          className="p-1.5 rounded-lg hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-all"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                  {expandedId === platform.id && (
                    <tr className="bg-muted/5">
                      <td colSpan={7} className="p-0">
                        <PlatformQuotesDrill platformId={platform.id} quoteStatus={quoteStatusFilter} />
                      </td>
                    </tr>
                  )}
                  </Fragment>
                ))}
              </tbody>
            </table>

            {/* Pagination Controls */}
            {totalPages > 1 && (
              <div className="flex flex-col sm:flex-row items-center justify-between gap-4 px-6 py-4 border-t border-border bg-muted/20">
                <span className="text-xs text-muted-foreground">
                  Mostrando <strong className="font-semibold text-foreground">{platforms.length}</strong> de <strong className="font-semibold text-foreground">{total}</strong> plataformas
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => setPage(p => Math.max(p - 1, 1))}
                    disabled={page === 1}
                    className="px-3 py-1.5 rounded-lg border border-border text-xs font-medium hover:bg-secondary disabled:opacity-50 disabled:pointer-events-none transition-all"
                  >
                    Anterior
                  </button>
                  {Array.from({ length: totalPages }).map((_, index) => {
                    const pageIndex = index + 1;
                    return (
                      <button
                        key={pageIndex}
                        onClick={() => setPage(pageIndex)}
                        className={`w-8 h-8 rounded-lg text-xs font-medium transition-all ${
                          page === pageIndex
                            ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
                            : 'border border-border hover:bg-secondary text-muted-foreground'
                        }`}
                      >
                        {pageIndex}
                      </button>
                    );
                  })}
                  <button
                    onClick={() => setPage(p => Math.min(p + 1, totalPages))}
                    disabled={page === totalPages}
                    className="px-3 py-1.5 rounded-lg border border-border text-xs font-medium hover:bg-secondary disabled:opacity-50 disabled:pointer-events-none transition-all"
                  >
                    Próxima
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Register/Edit Dialog (Drawer/Modal Layout) */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-200">
          <div className="relative w-full max-w-2xl bg-card border border-border rounded-xl shadow-2xl overflow-hidden flex flex-col animate-in zoom-in-95 duration-200 max-h-[90vh]">
            
            {/* ABSOLUTE CLOSE BUTTON (Top Right Corner with padding protection) */}
            <button
              onClick={handleCloseModal}
              className="absolute top-4 right-4 z-50 p-1.5 rounded-lg bg-secondary/80 hover:bg-secondary text-muted-foreground hover:text-foreground transition-all shadow-xs border border-border/40"
              title="Fechar tela"
            >
              <X className="h-4.5 w-4.5" />
            </button>

            {/* Modal Header */}
            <div className="p-6 border-b border-border mr-12">
              <h2 className="text-xl font-bold text-foreground flex items-center gap-2">
                <Building className="h-5.5 w-5.5 text-primary" />
                {selectedPlatform ? 'Editar Plataforma de Gestão' : 'Nova Plataforma de Gestão'}
              </h2>
              <p className="text-muted-foreground text-xs mt-1">
                Insira as informações cadastrais. Use a consulta rápida de CNPJ para autopreenchimento.
              </p>
            </div>

            {/* Form Scroll Area */}
            <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-6">
              
              {/* CNPJ Input & Public Search Button */}
              <div className="bg-muted/30 p-4 border border-border/60 rounded-lg space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <AlertCircle className="h-4 w-4 text-primary" />
                  Consulta Rápida Receita Federal
                </h3>
                <div className="flex gap-2 items-end">
                  <div className="flex-1">
                    <label className="block text-xs font-semibold text-muted-foreground mb-1">CNPJ da Plataforma *</label>
                    <input
                      type="text"
                      placeholder="00.000.000/0000-00"
                      value={cnpj}
                      onChange={(e) => handleCNPJChange(e.target.value)}
                      className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary focus:border-primary font-mono"
                      required
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleCNPJLookup}
                    disabled={isLoadingCNPJ || cnpj.replace(/\D/g, '').length !== 14}
                    className="bg-primary hover:bg-primary/95 disabled:bg-muted disabled:text-muted-foreground text-primary-foreground px-4 py-2 rounded-lg font-medium text-sm transition-all shadow-xs h-[38px] flex items-center gap-1.5"
                  >
                    {isLoadingCNPJ ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Consultar CNPJ'}
                  </button>
                </div>
              </div>

              {/* Main Fields Block */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-muted-foreground mb-1">Nome Fantasia *</label>
                  <input
                    type="text"
                    value={nomeFantasia}
                    onChange={(e) => setNomeFantasia(e.target.value)}
                    className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-muted-foreground mb-1">Razão Social *</label>
                  <input
                    type="text"
                    value={razaoSocial}
                    onChange={(e) => setRazaoSocial(e.target.value)}
                    className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-muted-foreground mb-1">Responsável na Empresa</label>
                  <input
                    type="text"
                    placeholder="Ex: João da Silva"
                    value={responsavel}
                    onChange={(e) => setResponsavel(e.target.value)}
                    className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-muted-foreground mb-1">Telefone *</label>
                  <input
                    type="text"
                    placeholder="(00) 00000-0000"
                    value={telefone}
                    onChange={(e) => handlePhoneChange(e.target.value)}
                    className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary"
                    required
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold text-muted-foreground mb-1">E-mail de Contato *</label>
                  <input
                    type="email"
                    placeholder="comercial@plataforma.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary"
                    required
                  />
                </div>
              </div>

              {/* Address Block */}
              <div className="space-y-4 pt-2 border-t border-border">
                <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <MapPin className="h-4 w-4 text-primary" />
                  Endereço e Localização
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-muted-foreground mb-1">CEP (Busca Automática)</label>
                    <div className="relative">
                      <input
                        type="text"
                        placeholder="00000-000"
                        value={cep}
                        onChange={(e) => handleCEPChange(e.target.value)}
                        className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary pr-8"
                      />
                      {isLoadingCEP && <Loader2 className="absolute right-2.5 top-2.5 h-4 w-4 text-primary animate-spin" />}
                    </div>
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-xs font-semibold text-muted-foreground mb-1">Endereço (Rua, Nº, Bairro)</label>
                    <input
                      type="text"
                      placeholder="Rua das Acácias, 123 - Centro"
                      value={endereco}
                      onChange={(e) => setEndereco(e.target.value)}
                      className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-xs font-semibold text-muted-foreground mb-1">Cidade</label>
                    <input
                      type="text"
                      value={cidade}
                      onChange={(e) => setCidade(e.target.value)}
                      className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-muted-foreground mb-1">Estado (UF)</label>
                    <input
                      type="text"
                      maxLength={2}
                      placeholder="SP"
                      value={estado}
                      onChange={(e) => setEstado(e.target.value.toUpperCase())}
                      className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary"
                    />
                  </div>
                </div>
              </div>

              {/* Valores Contratuais */}
              <div className="space-y-4 pt-4 border-t border-border">
                <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Building className="h-4 w-4 text-primary" />
                  Valores Contratuais dos Serviços
                </h3>
                
                {/* Serviços de Guincho */}
                <div className="bg-muted/10 p-4 border border-border/40 rounded-lg space-y-3">
                  <h4 className="text-xs font-semibold text-foreground border-b border-border/60 pb-1.5">Serviços de Guincho</h4>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-muted-foreground mb-1">Valor Base Guincho (R$)</label>
                      <input
                        type="number"
                        step="0.01"
                        placeholder="0.00"
                        value={valorBaseGuincho || ''}
                        onChange={(e) => setValorBaseGuincho(Number(e.target.value))}
                        className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-muted-foreground mb-1">Valor por KM (R$)</label>
                      <input
                        type="number"
                        step="0.01"
                        placeholder="0.00"
                        value={valorKmGuincho || ''}
                        onChange={(e) => setValorKmGuincho(Number(e.target.value))}
                        className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-muted-foreground mb-1">Valor Hora Parada (R$)</label>
                      <input
                        type="number"
                        step="0.01"
                        placeholder="0.00"
                        value={valorHoraParadaGuincho || ''}
                        onChange={(e) => setValorHoraParadaGuincho(Number(e.target.value))}
                        className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary"
                      />
                    </div>
                  </div>
                </div>

                {/* Serviços Mecânicos */}
                <div className="bg-muted/10 p-4 border border-border/40 rounded-lg space-y-3">
                  <h4 className="text-xs font-semibold text-foreground border-b border-border/60 pb-1.5">Serviços Mecânicos</h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-muted-foreground mb-1">Valor Serviço Mecânico (R$)</label>
                      <input
                        type="number"
                        step="0.01"
                        placeholder="0.00"
                        value={valorServicoMecanico || ''}
                        onChange={(e) => setValorServicoMecanico(Number(e.target.value))}
                        className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-muted-foreground mb-1">Valor Deslocamento (R$)</label>
                      <input
                        type="number"
                        step="0.01"
                        placeholder="0.00"
                        value={valorDeslocamento || ''}
                        onChange={(e) => setValorDeslocamento(Number(e.target.value))}
                        className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary"
                      />
                    </div>
                  </div>
                </div>

                {/* Mão de Obra */}
                <div className="bg-muted/10 p-4 border border-border/40 rounded-lg space-y-3">
                  <h4 className="text-xs font-semibold text-foreground border-b border-border/60 pb-1.5">Mão de Obra</h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-muted-foreground mb-1">Valor Hora Técnica (R$)</label>
                      <input
                        type="number"
                        step="0.01"
                        placeholder="0.00"
                        value={valorHoraTecnica || ''}
                        onChange={(e) => setValorHoraTecnica(Number(e.target.value))}
                        className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-muted-foreground mb-1">Valor Hora Especializada (R$)</label>
                      <input
                        type="number"
                        step="0.01"
                        placeholder="0.00"
                        value={valorHoraEspecializada || ''}
                        onChange={(e) => setValorHoraEspecializada(Number(e.target.value))}
                        className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Status and Notes Block */}
              <div className="space-y-4 pt-2 border-t border-border">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="md:col-span-1">
                    <label className="block text-xs font-semibold text-muted-foreground mb-1">Status da Integração *</label>
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value as 'ATIVO' | 'INATIVO')}
                      className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary"
                      required
                    >
                      <option value="ATIVO">ATIVO</option>
                      <option value="INATIVO">INATIVO</option>
                    </select>
                  </div>
                  <div className="md:col-span-2">
                    <label htmlFor="plataforma-cliente" className="block text-xs font-semibold text-muted-foreground mb-1">Cliente vinculado</label>
                    <select
                      id="plataforma-cliente"
                      value={clienteId}
                      onChange={(e) => setClienteId(e.target.value)}
                      className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary"
                    >
                      <option value="">{selectedPlatform ? 'Nenhum (cliente escolhido no orçamento)' : 'Automático pelo CNPJ da plataforma'}</option>
                      {clientOptions.map((c) => (
                        <option key={c.id} value={c.id}>{c.nome}{c.cnpj ? ` — ${c.cnpj}` : ''}</option>
                      ))}
                    </select>
                    <p className="mt-1 text-xs text-muted-foreground">No orçamento, ao escolher esta plataforma, o cliente e os veículos dele são carregados automaticamente.</p>
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-xs font-semibold text-muted-foreground mb-1">Observações Internas</label>
                    <textarea
                      placeholder="Observações ou particularidades técnicas de faturamento da plataforma..."
                      value={observacoes}
                      onChange={(e) => setObservacoes(e.target.value)}
                      rows={2}
                      className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:ring-1 focus:ring-primary"
                    />
                  </div>
                </div>
              </div>

              <ModalFooterActions
                onCancel={handleCloseModal}
                primaryLabel={selectedPlatform ? 'Salvar Alterações' : 'Confirmar Cadastro'}
                loading={isSaving}
                primaryType="submit"
                className="pt-4"
              />

            </form>
          </div>
        </div>
      )}

      {/* Modal de Histórico */}
      {isHistoryModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-200">
          <div className="relative w-full max-w-4xl bg-card border border-border rounded-xl shadow-2xl overflow-hidden flex flex-col animate-in zoom-in-95 duration-200 max-h-[90vh]">
            
            <button
              onClick={() => setIsHistoryModalOpen(false)}
              className="absolute top-4 right-4 z-50 p-1.5 rounded-lg bg-secondary/80 hover:bg-secondary text-muted-foreground hover:text-foreground transition-all shadow-xs border border-border/40"
              title="Fechar histórico"
            >
              <X className="h-4.5 w-4.5" />
            </button>

            <div className="p-6 border-b border-border mr-12">
              <h2 className="text-xl font-bold text-foreground flex items-center gap-2">
                <History className="h-5.5 w-5.5 text-primary" />
                Histórico Contratual — {historyPlatform?.nomeFantasia}
              </h2>
              <p className="text-muted-foreground text-xs mt-1">
                Auditoria de alterações e histórico de versões dos valores contratuais acordados.
              </p>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {isLoadingHistory ? (
                <div className="flex flex-col items-center justify-center py-20 gap-3">
                  <Loader2 className="h-8 w-8 text-primary animate-spin" />
                  <span className="text-muted-foreground text-sm font-medium">Carregando histórico do contrato...</span>
                </div>
              ) : historyList.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 px-4 text-center">
                  <div className="h-12 w-12 rounded-full bg-secondary flex items-center justify-center text-muted-foreground mb-4">
                    <History className="h-6 w-6" />
                  </div>
                  <h3 className="font-semibold text-lg text-foreground">Nenhuma alteração contratual registrada</h3>
                  <p className="text-muted-foreground text-sm max-w-sm mt-1">
                    Os valores definidos no cadastro inicial ainda não foram alterados ou versionados.
                  </p>
                </div>
              ) : (
                <div className="space-y-6">
                  {historyList.map((item: any) => (
                    <div key={item.id} className="relative pl-6 border-l-2 border-primary/20 pb-2 last:pb-0">
                      {/* Timeline indicator node */}
                      <span className="absolute -left-[7px] top-1.5 h-3 w-3 rounded-full bg-primary ring-4 ring-card" />
                      
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-3 bg-muted/40 px-3 py-2 rounded-lg border border-border/40">
                        <div className="flex items-center gap-2">
                          <span className="bg-primary/10 text-primary px-2.5 py-0.5 rounded-md text-xs font-bold">
                            Versão {item.versao}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            Alterado por: <strong className="text-foreground">{item.userName || 'Sistema'}</strong>
                          </span>
                        </div>
                        <span className="text-xs text-muted-foreground font-mono">
                          {new Date(item.createdAt).toLocaleString('pt-BR')}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                        {/* Guincho */}
                        <div className="border border-border/50 rounded-lg p-3 space-y-2 bg-card">
                          <h4 className="font-semibold text-foreground border-b border-border/30 pb-1">Serviços de Guincho</h4>
                          <div className="space-y-1">
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Valor Base:</span>
                              <span className="font-medium text-foreground">
                                R$ {item.valorBaseGuinchoAnt.toFixed(2)} → <strong className="text-emerald-600 dark:text-emerald-400">R$ {item.valorBaseGuinchoNovo.toFixed(2)}</strong>
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Valor por KM:</span>
                              <span className="font-medium text-foreground">
                                R$ {item.valorKmGuinchoAnt.toFixed(2)} → <strong className="text-emerald-600 dark:text-emerald-400">R$ {item.valorKmGuinchoNovo.toFixed(2)}</strong>
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Hora Parada:</span>
                              <span className="font-medium text-foreground">
                                R$ {item.valorHoraParadaGuinchoAnt.toFixed(2)} → <strong className="text-emerald-600 dark:text-emerald-400">R$ {item.valorHoraParadaGuinchoNovo.toFixed(2)}</strong>
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Mecânicos */}
                        <div className="border border-border/50 rounded-lg p-3 space-y-2 bg-card">
                          <h4 className="font-semibold text-foreground border-b border-border/30 pb-1">Serviços Mecânicos</h4>
                          <div className="space-y-1">
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Serv. Mecânico:</span>
                              <span className="font-medium text-foreground">
                                R$ {item.valorServicoMecanicoAnt.toFixed(2)} → <strong className="text-emerald-600 dark:text-emerald-400">R$ {item.valorServicoMecanicoNovo.toFixed(2)}</strong>
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Deslocamento:</span>
                              <span className="font-medium text-foreground">
                                R$ {item.valorDeslocamentoAnt.toFixed(2)} → <strong className="text-emerald-600 dark:text-emerald-400">R$ {item.valorDeslocamentoNovo.toFixed(2)}</strong>
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Mão de Obra */}
                        <div className="border border-border/50 rounded-lg p-3 space-y-2 bg-card">
                          <h4 className="font-semibold text-foreground border-b border-border/30 pb-1">Mão de Obra</h4>
                          <div className="space-y-1">
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Hora Técnica:</span>
                              <span className="font-medium text-foreground">
                                R$ {item.valorHoraTecnicaAnt.toFixed(2)} → <strong className="text-emerald-600 dark:text-emerald-400">R$ {item.valorHoraTecnicaNovo.toFixed(2)}</strong>
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Hora Especializ.:</span>
                              <span className="font-medium text-foreground">
                                R$ {item.valorHoraEspecializadaAnt.toFixed(2)} → <strong className="text-emerald-600 dark:text-emerald-400">R$ {item.valorHoraEspecializadaNovo.toFixed(2)}</strong>
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-4 border-t border-border bg-muted/20 flex justify-end">
              <button
                type="button"
                onClick={() => setIsHistoryModalOpen(false)}
                className="px-4 py-2 bg-secondary hover:bg-secondary/80 text-foreground font-medium rounded-lg text-sm transition-all border border-border/50 shadow-sm"
              >
                Voltar
              </button>
            </div>

          </div>
        </div>
      )}
    </div>
  );
}
