import { Edit, Copy, Trash2, Search, Filter, Eye, Paperclip, X, Printer } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useState, useEffect, useMemo } from 'react';
import { toast } from 'sonner';
import { QUOTE_STATUS_OPTIONS } from '../utils/constants';
import { AttachmentsUpload } from '../components/AttachmentsUpload';
import { ReportPrintHeader } from '../components/ReportPrintHeader';
import { WarrantyBadge } from '../components/WarrantyInfo';
import { VehicleStatusBadge } from '../components/VehicleStatus';

// Anexos de NF (peças e serviço) e comprovantes: liberados a partir de "Aguardando Pagamento"
const canAttach = (status: string) => status === 'Aguardando Pagamento' || status === 'Pago';

const getStatusColor = (status: string) => {
  switch (status) {
    case 'Orçamento':
    case 'Em Andamento':
    case 'Aguardando Aprovação':
      return 'bg-purple-500';
    case 'Aprovado':
      return 'bg-emerald-500';
    case 'Aguardando Pagamento':
      return 'bg-amber-500';
    case 'Emitir Nota Fiscal':
      return 'bg-teal-500';
    case 'Cobertura':
      return 'bg-indigo-500';
    case 'Parcialmente Pago':
      return 'bg-blue-500';
    case 'Pago':
      return 'bg-sky-500';
    case 'Cancelado':
      return 'bg-rose-500';
    default:
      return 'bg-slate-500';
  }
};

const getStatusBadgeClasses = (status: string) => {
  switch (status) {
    case 'Orçamento':
    case 'Em Andamento':
    case 'Aguardando Aprovação':
      return 'bg-purple-500/10 text-purple-600 border-purple-500/20';
    case 'Aprovado':
      return 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20';
    case 'Aguardando Pagamento':
      return 'bg-amber-500/10 text-amber-600 border-amber-500/20';
    case 'Emitir Nota Fiscal':
      return 'bg-teal-500/10 text-teal-600 border-teal-500/20';
    case 'Cobertura':
      return 'bg-indigo-500/10 text-indigo-600 border-indigo-500/20';
    case 'Parcialmente Pago':
      return 'bg-blue-500/10 text-blue-600 border-blue-500/20';
    case 'Pago':
      return 'bg-sky-500/10 text-sky-600 border-sky-500/20';
    case 'Cancelado':
      return 'bg-rose-500/10 text-rose-600 border-rose-500/20';
    default:
      return 'bg-slate-500/10 text-slate-600 border-slate-500/20';
  }
};

export function QuotesList() {
  const [stats, setStats] = useState<any>(null);
  const [quotes, setQuotes] = useState<any[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilters, setStatusFilters] = useState<string[]>([]);
  const [showStatusDropdown, setShowStatusDropdown] = useState(false);
  const [clientSearchTerm, setClientSearchTerm] = useState('');
  const [selectedClientId, setSelectedClientId] = useState<string>('all');
  const [vehiclePlateFilter, setVehiclePlateFilter] = useState('');
  const [showClientsDropdown, setShowClientsDropdown] = useState(false);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [isPrinting, setIsPrinting] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const navigate = useNavigate();

  // Modal de Anexos
  const [isAttachmentModalOpen, setIsAttachmentModalOpen] = useState(false);
  const [selectedQuoteForAttachment, setSelectedQuoteForAttachment] = useState<any>(null);

  const clientsList = useMemo(() => {
    const map = new Map();
    quotes.forEach((q: any) => {
      if (q.client && q.client.id && q.client.nome) {
        map.set(q.client.id, q.client.nome);
      }
    });
    return Array.from(map.entries()).map(([id, nome]) => ({ id, nome }));
  }, [quotes]);

  const fetchStats = async () => {
    try {
      const token = localStorage.getItem('token');
      const response = await fetch('/dashboard', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        const data = await response.json();
        setStats(data);
      }
    } catch (error) {
      console.error("Failed to load dashboard stats", error);
    }
  };

  const fetchQuotes = async () => {
    try {
      const token = localStorage.getItem('token');
      const response = await fetch('/quotes', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        const data = await response.json();
        setQuotes(data);
      }
    } catch (error) {
      console.error("Failed to load quotes list", error);
    }
  };

  useEffect(() => {
    fetchStats();
    fetchQuotes();
  }, []);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, statusFilters, startDate, endDate, selectedCompanyId, selectedClientId, vehiclePlateFilter]);

  const handleDelete = async (id: string) => {
    if (!window.confirm('Tem certeza de que deseja excluir este orçamento?')) {
      return;
    }

    try {
      const token = localStorage.getItem('token');
      const response = await fetch(`/quotes/${id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (response.ok) {
        toast.success('Orçamento excluído com sucesso!');
        fetchStats();
        fetchQuotes();
      } else {
        toast.error('Erro ao excluir orçamento.');
      }
    } catch (error) {
      console.error('Failed to delete quote', error);
      toast.error('Erro de conexão ao excluir.');
    }
  };

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
  };

  const filteredQuotes = quotes.filter((quote: any) => {
    if (selectedCompanyId !== 'all' && quote.company?.id !== selectedCompanyId) {
      return false;
    }
    
    const normalizedStatus = (quote.status === 'Orçamento' || quote.status === 'Em Andamento') 
      ? 'Aguardando Aprovação' 
      : (quote.status || 'Aguardando Aprovação');

    if (statusFilters.length > 0 && !statusFilters.includes(normalizedStatus)) {
      return false;
    }

    if (selectedClientId !== 'all' && quote.client?.id !== selectedClientId) {
      return false;
    }
    
    if (searchTerm) {
      const cleanSearch = searchTerm.trim().toLowerCase().replace('#', '');
      const numStr = String(quote.numeroOrcamento);
      const clientName = quote.client?.nome?.toLowerCase() || '';
      if (!numStr.includes(cleanSearch) && !clientName.includes(cleanSearch)) {
        return false;
      }
    }
    
    if (vehiclePlateFilter) {
      const cleanPlate = vehiclePlateFilter.trim().replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
      const quotePlate = quote.veiculoPlaca?.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || '';
      if (!quotePlate.includes(cleanPlate)) {
        return false;
      }
    }
    
    if (startDate) {
      const start = new Date(startDate);
      start.setHours(0, 0, 0, 0);
      const quoteDate = new Date(quote.createdAt);
      if (quoteDate < start) return false;
    }
    if (endDate) {
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      const quoteDate = new Date(quote.createdAt);
      if (quoteDate > end) return false;
    }
    
    return true;
  });

  const totalFiltrado = filteredQuotes.reduce((acc, q) => acc + (Number(q.total) || 0), 0);
  const totalPecaFiltrado = filteredQuotes.reduce((acc, q) => acc + (q.items?.filter((i: any) => i.tipo === 'Peça').reduce((itemAcc: number, i: any) => itemAcc + Number(i.valorTotal || 0), 0) || 0), 0);
  const totalServicoFiltrado = filteredQuotes.reduce((acc, q) => acc + (q.items?.filter((i: any) => i.tipo === 'Mão de Obra').reduce((itemAcc: number, i: any) => itemAcc + Number(i.valorTotal || 0), 0) || 0), 0);

  const totalItems = filteredQuotes.length;
  const itemsPerPage = 10;
  const totalPages = Math.ceil(totalItems / itemsPerPage) || 1;
  const paginatedQuotes = filteredQuotes.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  const displayedQuotes = isPrinting ? filteredQuotes : paginatedQuotes;

  const handlePrint = () => {
    setIsPrinting(true);
    setTimeout(() => {
      window.print();
      setIsPrinting(false);
    }, 300);
  };

  const totalsByStatus = useMemo(() => {
    return filteredQuotes.reduce((acc, quote) => {
      const status = quote.status || 'Orçamento';
      if (!acc[status]) acc[status] = 0;
      acc[status] += Number(quote.total) || 0;
      return acc;
    }, {} as Record<string, number>);
  }, [filteredQuotes]);

  return (
    <div className="space-y-6 print:space-y-0 print:bg-white print:m-0 print:p-0">
      <style>{`
        @media print {
          body, html, #root { height: auto !important; overflow: visible !important; background: white !important; }
          .no-print { display: none !important; }
          .print-area { margin: 0 !important; padding: 0 !important; width: 100% !important; max-width: 100% !important; border: none !important; box-shadow: none !important; }
        }
      `}</style>
      <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4 no-print">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            📋 Gestão de Orçamentos
          </h1>
          <p className="text-muted-foreground text-sm">Visualização completa de orçamentos gerados, filtragem avançada e controle de execução.</p>
        </div>
        <div className="flex gap-2 shrink-0">
          <button 
            onClick={handlePrint}
            className="bg-muted text-foreground border border-border px-4 py-2 rounded-lg font-medium shadow-sm hover:bg-muted/80 transition flex items-center gap-2"
          >
            <Printer size={18} />
            Imprimir
          </button>
          <button 
            onClick={() => navigate('/quotes/new')}
            className="bg-primary text-primary-foreground px-4 py-2 rounded-lg font-medium shadow hover:bg-primary/90 transition text-center"
          >
            Novo Orçamento
          </button>
        </div>
      </div>

      <div className="bg-card border border-border rounded-xl shadow-sm overflow-hidden print-area print:border-none print:shadow-none">
        <div className="p-6 border-b border-border space-y-4 no-print">
          <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4">
            <h2 className="text-lg font-semibold flex items-center gap-2">
              <Filter size={18} className="text-muted-foreground" />
              Filtrar Orçamentos
            </h2>
            
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground whitespace-nowrap">Empresa:</span>
              <select 
                value={selectedCompanyId} 
                onChange={(e) => setSelectedCompanyId(e.target.value)}
                className="bg-background border border-border rounded-lg px-3 py-1.5 text-sm outline-none focus:border-primary transition"
              >
                <option value="all">Todas as Empresas</option>
                {stats?.companyBreakdown?.map((c: any) => (
                  <option key={c.companyId} value={c.companyId}>{c.companyName}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4 pt-2">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted-foreground">Número ou Termo</label>
              <div className="relative">
                <input 
                  type="text" 
                  placeholder="Buscar..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full bg-background border border-border rounded-lg pl-9 pr-3 py-1.5 text-sm outline-none focus:border-primary transition"
                />
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              </div>
            </div>

            <div className="space-y-1 relative">
              <label className="text-xs font-semibold text-muted-foreground">Cliente</label>
              <div className="relative">
                <input 
                  type="text" 
                  placeholder="Buscar cliente..."
                  value={clientSearchTerm}
                  onChange={(e) => {
                    setClientSearchTerm(e.target.value);
                    setShowClientsDropdown(true);
                    if (!e.target.value) {
                      setSelectedClientId('all');
                    }
                  }}
                  onFocus={() => setShowClientsDropdown(true)}
                  onBlur={() => {
                    setTimeout(() => setShowClientsDropdown(false), 200);
                  }}
                  className="w-full bg-background border border-border rounded-lg pl-3 pr-8 py-1.5 text-sm outline-none focus:border-primary transition"
                  autoComplete="off"
                />
                {selectedClientId !== 'all' && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedClientId('all');
                      setClientSearchTerm('');
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground font-bold text-xs"
                    title="Limpar cliente"
                  >
                    ✕
                  </button>
                )}
              </div>

              {showClientsDropdown && (
                <div className="absolute z-50 w-full mt-1 bg-background border border-border rounded-lg shadow-lg max-h-60 overflow-y-auto divide-y divide-border/50 animate-in fade-in duration-100">
                  {clientsList
                    .filter(c => c.nome.toLowerCase().includes(clientSearchTerm.toLowerCase()))
                    .map(c => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setSelectedClientId(c.id);
                          setClientSearchTerm(c.nome);
                          setShowClientsDropdown(false);
                        }}
                        className={`w-full text-left px-3 py-2 text-xs hover:bg-muted/70 transition-colors flex items-center justify-between ${
                          selectedClientId === c.id ? 'bg-primary/5 font-semibold text-primary' : 'text-foreground'
                        }`}
                      >
                        {c.nome}
                      </button>
                    ))}
                  {clientsList.filter(c => c.nome.toLowerCase().includes(clientSearchTerm.toLowerCase())).length === 0 && (
                    <div className="p-3 text-xs text-muted-foreground text-center">
                      Nenhum cliente encontrado
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted-foreground">Placa Veículo</label>
              <div className="relative">
                <input 
                  type="text" 
                  placeholder="Ex: ABC1D23"
                  value={vehiclePlateFilter}
                  onChange={(e) => setVehiclePlateFilter(e.target.value.toUpperCase())}
                  className="w-full bg-background border border-border rounded-lg pl-3 pr-3 py-1.5 text-sm outline-none focus:border-primary transition"
                />
              </div>
            </div>

            <div className="space-y-1 relative">
              <label className="text-xs font-semibold text-muted-foreground">Status</label>
              <div 
                className="w-full bg-background border border-border rounded-lg px-3 py-1.5 text-sm outline-none focus-within:border-primary transition cursor-pointer flex justify-between items-center"
                onClick={() => setShowStatusDropdown(!showStatusDropdown)}
              >
                <span className="truncate">
                  {statusFilters.length === 0 ? 'Todos os Status' : `${statusFilters.length} selecionado(s)`}
                </span>
                <span className="text-muted-foreground text-[10px]">▼</span>
              </div>

              {showStatusDropdown && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setShowStatusDropdown(false)} />
                  <div className="absolute z-50 w-full mt-1 bg-background border border-border rounded-lg shadow-lg max-h-60 overflow-y-auto py-1 animate-in fade-in duration-100">
                    <label className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-muted/70 cursor-pointer">
                      <input 
                        type="checkbox" 
                        checked={statusFilters.length === 0}
                        onChange={() => setStatusFilters([])}
                        className="rounded border-border text-primary focus:ring-primary accent-primary"
                      />
                      <span className="truncate">Todos os Status</span>
                    </label>
                    {QUOTE_STATUS_OPTIONS.map(status => (
                      <label key={status} className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-muted/70 cursor-pointer">
                        <input 
                          type="checkbox" 
                          checked={statusFilters.includes(status)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setStatusFilters([...statusFilters, status]);
                            } else {
                              setStatusFilters(statusFilters.filter(s => s !== status));
                            }
                          }}
                          className="rounded border-border text-primary focus:ring-primary accent-primary"
                        />
                        <span className="truncate">{status}</span>
                      </label>
                    ))}
                  </div>
                </>
              )}
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted-foreground">Data Início</label>
              <input 
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full bg-background border border-border rounded-lg px-3 py-1.5 text-sm outline-none focus:border-primary transition"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted-foreground">Data Fim</label>
              <input 
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full bg-background border border-border rounded-lg px-3 py-1.5 text-sm outline-none focus:border-primary transition"
              />
            </div>
          </div>

          <div className="flex justify-between items-end pt-4 mt-2 border-t border-border">
            <div className="flex flex-col gap-1">
              <span className="text-sm text-muted-foreground">
                Exibindo <strong className="text-foreground">{filteredQuotes.length}</strong> registro(s)
              </span>
              {Object.keys(totalsByStatus).length > 0 && (
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mt-2 text-xs text-muted-foreground">
                  {Object.entries(totalsByStatus).map(([status, value]) => (
                    <span key={status} className="flex items-center gap-1.5">
                      <span className={`w-2 h-2 rounded-full ${getStatusColor(status)}`}></span>
                      <span>
                        {status}: <strong className="text-foreground">{formatCurrency(value as number)}</strong>
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="flex gap-4 sm:gap-6 text-sm">
              <div className="text-right">
                <span className="text-muted-foreground block text-xs">Total Peça:</span>
                <strong className="text-slate-700">
                  {formatCurrency(totalPecaFiltrado)}
                </strong>
              </div>
              <div className="text-right">
                <span className="text-muted-foreground block text-xs">Total Serviço:</span>
                <strong className="text-slate-700">
                  {formatCurrency(totalServicoFiltrado)}
                </strong>
              </div>
              <div className="text-right">
                <span className="text-muted-foreground block text-xs">Valor Total:</span>
                <strong className="text-emerald-600 text-base">
                  {formatCurrency(totalFiltrado)}
                </strong>
              </div>
            </div>
          </div>
        </div>

        <ReportPrintHeader
          company={filteredQuotes[0]?.company || {}}
          title="Relatório de Orçamentos"
          subtitle={`Total de Registros: ${filteredQuotes.length} • Peça: ${formatCurrency(totalPecaFiltrado)} • Serviço: ${formatCurrency(totalServicoFiltrado)} • Total: ${formatCurrency(totalFiltrado)}`}
        />

        <div className="w-full overflow-x-auto scrollbar-thin">
          <table className="w-full text-left border-collapse table-fixed break-words min-w-[1280px]">
            <thead>
              <tr className="bg-muted/50 border-b border-border text-muted-foreground text-sm">
                <th className="py-4 pl-4 pr-2 font-medium w-[100px]">Nº</th>
                <th className="p-4 font-medium hidden md:table-cell w-[22%]">Emitente</th>
                <th className="p-4 font-medium w-[25%]">Cliente</th>
                <th className="p-4 font-medium hidden lg:table-cell w-[110px]">Data</th>
                <th className="p-4 font-medium hidden xl:table-cell w-[150px]">Status</th>
                <th className="p-4 font-medium w-[130px]">Total Peça</th>
                <th className="p-4 font-medium w-[130px]">Total Serviço</th>
                <th className="p-4 font-medium w-[130px]">Valor Entrada</th>
                <th className="p-4 font-medium w-[130px]">Valor Parcelado</th>
                <th className="p-4 font-medium w-[130px]">Valor Total</th>
                <th className="p-4 font-medium w-[160px] text-center lg:text-left no-print">Ações</th>
              </tr>
            </thead>
            <tbody>
              {displayedQuotes.map((quote: any) => (
                <tr key={quote.id} className="border-b border-border hover:bg-muted/10 transition-colors">
                  <td className="py-4 pl-4 pr-2 font-semibold text-primary truncate">
                    #{String(quote.numeroOrcamento).padStart(5, '0')}
                  </td>
                  <td className="p-4 font-medium text-muted-foreground truncate hidden md:table-cell" title={quote.company?.razaoSocial}>
                    {quote.company?.razaoSocial || 'N/A'}
                  </td>
                  <td className="p-4 truncate">
                    <div className="font-semibold text-foreground truncate">{quote.client?.nome}</div>
                    {(quote.veiculoModelo || quote.veiculoPlaca) && (
                      <div className="text-[10px] text-muted-foreground mt-1 flex items-center gap-1.5 flex-wrap">
                        {quote.veiculoPlaca && (
                          <span className="bg-muted px-1.5 py-0.5 rounded font-mono text-[9px] uppercase border border-border">
                            {quote.veiculoPlaca}
                          </span>
                        )}
                        {quote.veiculoModelo && <span className="truncate">{quote.veiculoModelo}</span>}
                      </div>
                    )}
                  </td>
                  <td className="p-4 text-muted-foreground text-sm hidden lg:table-cell truncate">
                    {new Date(quote.createdAt).toLocaleDateString('pt-BR')}
                  </td>
                  <td className="p-4 text-sm hidden xl:table-cell">
                    <span className={`inline-block whitespace-nowrap px-2.5 py-1 rounded-full text-[10px] font-semibold border truncate text-center ${getStatusBadgeClasses(quote.status)}`}>
                      {(quote.status === 'Orçamento' || quote.status === 'Em Andamento') ? 'Aguardando Aprovação' : (quote.status || 'Aguardando Aprovação')}
                    </span>
                    {quote.statusVeiculo && (
                      <VehicleStatusBadge status={quote.statusVeiculo} className="mt-1.5 flex w-fit" />
                    )}
                  </td>
                  <td className="p-4 font-semibold text-slate-700 text-sm truncate">
                    {formatCurrency(quote.items?.filter((i: any) => i.tipo === 'Peça').reduce((acc: number, i: any) => acc + Number(i.valorTotal || 0), 0) || 0)}
                  </td>
                  <td className="p-4 font-semibold text-slate-700 text-sm truncate">
                    {formatCurrency(quote.items?.filter((i: any) => i.tipo === 'Mão de Obra').reduce((acc: number, i: any) => acc + Number(i.valorTotal || 0), 0) || 0)}
                  </td>
                  <td className="p-4 font-semibold text-slate-700 text-sm truncate">
                    {formatCurrency(quote.valorEntrada || 0)}
                  </td>
                  <td className="p-4 font-semibold text-indigo-600 text-sm truncate">
                    {formatCurrency(quote.condicaoPagamento === 'Parcelado' ? Math.max(0, quote.total - (quote.valorEntrada || 0)) : 0)}
                  </td>
                  <td className="p-4 text-sm">
                    <span className="block truncate font-bold text-emerald-600">{formatCurrency(quote.total)}</span>
                    <WarrantyBadge garantia={quote.garantiaInfo} className="mt-1" />
                  </td>
                  <td className="p-4 no-print">
                    <div className="flex gap-1.5 justify-center lg:justify-start items-center">
                      <button 
                        onClick={() => navigate(`/quotes/view/${quote.id}`)}
                        className="p-2 bg-emerald-500/10 text-emerald-600 rounded-lg hover:bg-emerald-500/25 transition active:scale-95 duration-150 flex items-center justify-center"
                        title="Visualizar"
                      >
                        <Eye size={16} />
                      </button>
                      <button 
                        onClick={() => navigate(`/quotes/edit/${quote.id}`)}
                        className="p-2 bg-blue-500/10 text-blue-600 rounded-lg hover:bg-blue-500/25 transition active:scale-95 duration-150 flex items-center justify-center disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-blue-500/10"
                        title="Editar"
                      >
                        <Edit size={16} />
                      </button>
                      <button 
                        onClick={() => {
                          setSelectedQuoteForAttachment(quote);
                          setIsAttachmentModalOpen(true);
                        }}
                        disabled={!canAttach(quote.status)}
                        className={`p-2 rounded-lg transition active:scale-95 duration-150 flex items-center justify-center ${
                          canAttach(quote.status)
                            ? 'bg-sky-500/10 text-sky-600 hover:bg-sky-500/25' 
                            : 'bg-muted text-muted-foreground opacity-30 cursor-not-allowed'
                        }`}
                        title={canAttach(quote.status) ? "Anexar notas fiscais e comprovantes" : "Disponível a partir de Aguardando Pagamento"}
                      >
                        <Paperclip size={16} />
                      </button>
                      <button 
                        onClick={() => navigate(`/quotes/new?clone=${quote.id}`)}
                        className="p-2 bg-amber-500/10 text-amber-600 rounded-lg hover:bg-amber-500/25 transition active:scale-95 duration-150 flex items-center justify-center"
                        title="Clonar"
                      >
                        <Copy size={16} />
                      </button>
                      <button 
                        onClick={() => handleDelete(quote.id)}
                        disabled={quote.status === 'Pago'}
                        className="p-2 bg-rose-500/10 text-rose-600 rounded-lg hover:bg-rose-500/25 transition active:scale-95 duration-150 flex items-center justify-center disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-rose-500/10"
                        title={quote.status === 'Pago' ? "Orçamentos pagos não podem ser excluídos" : "Excluir"}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {displayedQuotes.length === 0 && (
                <tr>
                  <td colSpan={9} className="p-8 text-center text-muted-foreground">
                    Nenhum orçamento encontrado para os critérios selecionados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {!isPrinting && totalPages > 1 && (
          <div className="p-4 border-t border-border flex flex-col sm:flex-row justify-between items-center gap-4 bg-muted/20">
            <span className="text-sm text-muted-foreground text-center sm:text-left">
              Mostrando <strong className="text-foreground">{Math.min(totalItems, (currentPage - 1) * itemsPerPage + 1)}</strong> a{' '}
              <strong className="text-foreground">{Math.min(totalItems, currentPage * itemsPerPage)}</strong> de{' '}
              <strong className="text-foreground">{totalItems}</strong> orçamentos
            </span>
            
            <div className="flex items-center gap-1 flex-wrap justify-center">
              <button 
                onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                disabled={currentPage === 1}
                className="px-3 py-1.5 text-xs font-medium border border-border rounded-lg bg-background hover:bg-muted disabled:opacity-50 disabled:hover:bg-background transition"
              >
                Anterior
              </button>
              
              {Array.from({ length: totalPages }, (_, i) => i + 1).map(page => (
                <button
                  key={page}
                  onClick={() => setCurrentPage(page)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition ${
                    currentPage === page 
                      ? 'bg-primary text-primary-foreground border-primary' 
                      : 'bg-background hover:bg-muted border-border text-foreground'
                  }`}
                >
                  {page}
                </button>
              ))}
              
              <button 
                onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                disabled={currentPage === totalPages}
                className="px-3 py-1.5 text-xs font-medium border border-border rounded-lg bg-background hover:bg-muted disabled:opacity-50 disabled:hover:bg-background transition"
              >
                Próximo
              </button>
            </div>
          </div>
        )}
      </div>

      {isAttachmentModalOpen && selectedQuoteForAttachment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4">
          <div className="bg-background rounded-xl shadow-xl w-full max-w-4xl border border-border">
            <div className="flex justify-between items-center p-4 border-b border-border">
              <h2 className="text-lg font-bold flex items-center gap-2">
                <Paperclip className="h-5 w-5 text-primary" />
                Anexos - OS #{String(selectedQuoteForAttachment.numeroOrcamento).padStart(5, '0')}
              </h2>
              <button onClick={() => setIsAttachmentModalOpen(false)} className="text-muted-foreground hover:text-foreground">
                <X className="h-5 w-5" />
              </button>
            </div>
            
            <div className="p-6">
              <AttachmentsUpload quoteId={selectedQuoteForAttachment.id} />
            </div>

            <div className="p-4 border-t border-border flex justify-end bg-muted/20">
              <button 
                onClick={() => setIsAttachmentModalOpen(false)}
                className="px-4 py-2 text-sm font-medium rounded-lg bg-primary text-primary-foreground hover:bg-primary/90"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
