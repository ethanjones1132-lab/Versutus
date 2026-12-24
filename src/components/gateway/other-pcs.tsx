/** Every saved PC that is not on the line, how each is reached, and adding one. */
import { useRouter } from 'expo-router';
import { View } from 'react-native';

import { SectionHead } from '@/components/tools/section-head';
import { RowGroup, RowGroupRow } from '@/components/ui';
import { useGateway } from '@/context/gateway-provider';
import { useGatewayReachability } from '@/hooks/use-gateway-reachability';
import { gatewayName } from '@/lib/gateway/gateway-name';
import { alsoTitle, pcSubtitle } from '@/lib/gateway/on-this-pc';

export function OtherPcs({ onPick }: { onPick: (id: string, reachability?: string) => void }) {
  const router = useRouter();
  const { gateways, activeGateway, status } = useGateway();
  const reachability = useGatewayReachability({ gateways, activeGateway, status });
  // A child profile is a provider under its parent, not another PC.
  const others = gateways.filter((item) => !item.parentId && item.id !== activeGateway?.id);

  return (
    <View testID="other-pcs">
      <SectionHead title={activeGateway ? 'Other PCs' : 'Your PCs'} />
      <RowGroup>
        {others.map((gateway) => {
          const state = reachability[gateway.id]?.state;
          const same = !!activeGateway?.gateId && gateway.gateId === activeGateway.gateId;
          return (
            <View key={gateway.id} testID={`other-pc-${gateway.id}`}>
              <RowGroupRow
                title={same ? alsoTitle(gatewayName(gateway), gateway.url) : gatewayName(gateway)}
                subtitle={
                  same
                    ? `The same PC${state === 'unreachable' ? ' · not reachable now' : ''}`
                    : pcSubtitle(gateway.url, state)
                }
                subtitleLines={2}
                icon={{ ios: 'desktopcomputer', android: 'desktop_windows', web: 'desktop_windows' }}
                onPress={() => onPick(gateway.id, state)}
              />
            </View>
          );
        })}
        <View testID="add-a-pc">
          <RowGroupRow
            title="Add a PC"
            subtitle="Scan a code or type an address"
            subtitleLines={2}
            icon={{ ios: 'plus', android: 'add', web: 'add' }}
            chevron={false}
            onPress={() => router.push('/gateway/setup?section=add')}
          />
        </View>
      </RowGroup>
    </View>
  );
}
