import React from 'react';
import { Shop } from './Shop';
import { AppState, ShopItem } from '../../types';

interface ShopViewProps {
  state: AppState;
  handlePurchase: (item: any) => void;
  handleDraw: (poolId: string, amount: number) => void;
  resetIchibanPool: (poolId: string) => void;
  setDrawResult: (result: any) => void;
  openGuideBook: (chapter: number) => void;
  onSetActivePool?: (type: 'gacha' | 'ichiban', poolId: string) => void;
  onOpenSettings?: () => void;
  /** Creates a shop item straight from an empty shelf slot. */
  onUpdateShopItems?: (items: ShopItem[]) => void;
}

export const ShopView: React.FC<ShopViewProps> = ({ 
  state, 
  handlePurchase, 
  handleDraw, 
  resetIchibanPool, 
  setDrawResult,
  openGuideBook,
  onSetActivePool,
  onOpenSettings,
  onUpdateShopItems
}) => {
  return (
    <div className="w-full sd-page-pad">
      <Shop 
        coins={state.coins} 
        shopItems={state.shopItems || []}
        gachaPools={state.gachaPools || []}
        activeGachaPoolId={state.activeGachaPoolId}
        activeIchibanPoolId={state.activeIchibanPoolId}
        onPurchase={handlePurchase}
        onDrawGacha={handleDraw}
        onResetIchiban={(id) => {
          resetIchibanPool(id);
          setTimeout(() => setDrawResult(null), 50);
        }}
        onShowCoinGuide={() => openGuideBook(5)}
        onSetActivePool={onSetActivePool}
        onOpenSettings={onOpenSettings}
        onUpdateShopItems={onUpdateShopItems}
      />
    </div>
  );
};

