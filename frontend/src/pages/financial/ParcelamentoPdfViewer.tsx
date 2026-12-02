import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { DocumentViewer } from '../DocumentViewer';
import { ParcelamentoPdfTemplate } from '../../components/ParcelamentoPdfTemplate';
import { renderElementToPdfBlob } from '../../hooks/useGeneratePdf';
import { parcelamentoApi, type EmpresaPdf, type ParcelamentoDetalhe } from '../../services/parcelamento';
import { portalGestorApi } from '../../services/portalGestor';
import { toPdfData } from '../../utils/parcelamento';

type Loaded = { blob: Blob; filename: string; title: string };

/**
 * /financial/parcelamentos/:id/pdf (oficina) e /portal/parcelamentos/:id/pdf (cliente):
 * página do Demonstrativo de Parcelamento. Recebe o PDF da tela de origem ou, aberta
 * direto, carrega o parcelamento pela API (que aplica as permissões) e gera o PDF.
 */
export function ParcelamentoPdfViewer({ source }: { source: 'oficina' | 'portal' }) {
  const { id = '' } = useParams();
  const [dados, setDados] = useState<{ p: ParcelamentoDetalhe; empresa: EmpresaPdf | null } | null>(null);
  const templateRef = useRef<HTMLDivElement>(null);
  const resolver = useRef<((d: Loaded) => void) | null>(null);
  const rejecter = useRef<((e: unknown) => void) | null>(null);

  useEffect(() => {
    if (!dados || !templateRef.current || !resolver.current) return;
    const filename = `parcelamento-${dados.p.codigo}.pdf`;
    renderElementToPdfBlob(templateRef.current, filename)
      .then(blob => resolver.current?.({ blob, filename, title: `Parcelamento ${dados.p.codigo}` }))
      .catch(e => rejecter.current?.(e));
  }, [dados]);

  const loadFallback = () => new Promise<Loaded>((resolve, reject) => {
    resolver.current = resolve;
    rejecter.current = reject;
    const load = source === 'portal'
      ? portalGestorApi.parcelamentos().then(r => {
        const p = r.parcelamentos.find(x => x.id === id);
        if (!p) throw { response: { status: 404 } };
        return { p, empresa: r.empresa };
      })
      : parcelamentoApi.get(id).then(p => ({ p, empresa: p.empresa || null }));
    load.then(setDados).catch(reject);
  });

  return (
    <>
      <DocumentViewer initialTitle="Demonstrativo de Parcelamento" loadFallback={loadFallback} />
      {dados && (
        <div className="absolute left-[-9999px] top-[-9999px]" aria-hidden="true">
          <ParcelamentoPdfTemplate ref={templateRef} data={toPdfData(dados.p)} empresa={dados.empresa} />
        </div>
      )}
    </>
  );
}
