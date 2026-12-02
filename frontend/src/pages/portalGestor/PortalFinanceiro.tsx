import { PortalParcelamentos } from './PortalParcelamentos';
import { PageHeader } from './ui';

/** Financeiro do Portal do Gestor: parcelamentos emitidos pela oficina para a empresa. */
export function PortalFinanceiro() {
  return (
    <>
      <PageHeader title="Financeiro" description="Parcelamentos emitidos pela oficina para a sua empresa." />
      <PortalParcelamentos />
    </>
  );
}
