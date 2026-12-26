// 目印の港。世界の果てにあり、沖に公海がある 24 の港（docs/rules-draft.md「海の決め方」）
export type FathomPort = {
    name: string
    query: string
    label: string
    /** 港の緯度・経度。目印として、ソナーに日本から見た方角と距離で映す。潜るのはここから数百 km 先の公海（offshoreData.ts）。画面では、この港から見た方角と距離で言う */
    lat: number
    lon: number
  }
  
  export const PORTS: FathomPort[] = [
    // 北極圏・極北
    { name: 'Svalbard', query: 'Svalbard, NO', label: '北極圏 / スヴァールバル', lat: 78.75, lon: 20.35 },
    { name: 'Nuuk', query: 'Nuuk, GL', label: 'グリーンランド / ヌーク', lat: 64.18, lon: -51.74 },
    { name: 'Utqiagvik', query: 'Utqiagvik, US', label: 'アラスカ最北 / ウトキアグヴィク', lat: 71.29, lon: -156.79 },
    // 暖かい海が少なかったので、似た北極圏の海（トロムソ・イカルイト）と入れ替えた
    { name: 'Galapagos', query: 'Puerto Ayora, EC', label: '赤道の太平洋 / ガラパゴス諸島', lat: -0.75, lon: -90.31 },
    { name: 'Rodrigues', query: 'Port Mathurin, MU', label: 'インド洋の孤島 / ロドリゲス島', lat: -19.68, lon: 63.42 },
    // インド洋の東（東経 64〜123 度）に、月が昇ったばかりの海がない時間が残っていたので足した
    { name: 'Cocos Islands', query: 'West Island, CC', label: 'インド洋の環礁 / ココス諸島', lat: -12.19, lon: 96.83 },
    
    // 絶海の孤島
    { name: 'Tristan da Cunha', query: 'Edinburgh of the Seven Seas, SH', label: '世界一孤立した島 / トリスタン・ダ・クーニャ', lat: -37.07, lon: -12.31 },
    { name: 'Easter Island', query: 'Hanga Roa, CL', label: '絶海 / イースター島', lat: -27.15, lon: -109.43 },
    { name: 'Pitcairn', query: 'Adamstown, PN', label: '絶海 / ピトケアン諸島', lat: -25.07, lon: -130.1 },
    { name: 'Faroe Islands', query: 'Torshavn, FO', label: '北大西洋 / フェロー諸島', lat: 62.01, lon: -6.77 },
    { name: 'Azores', query: 'Ponta Delgada, PT', label: '大西洋の孤島 / アゾレス諸島', lat: 37.74, lon: -25.67 },
    
    // 世界の南端
    { name: 'Ushuaia', query: 'Ushuaia, AR', label: '世界最南端の都市 / ウシュアイア', lat: -54.81, lon: -68.32 },
    // ウシュアイアと近いプンタ・アレーナスの代わりに、タスマン海の孤島へ
    { name: 'Lord Howe Island', query: 'Lord Howe Island, AU', label: 'タスマン海の孤島 / ロード・ハウ島', lat: -31.55, lon: 159.09 },
    { name: 'Stanley', query: 'Stanley, FK', label: 'フォークランド諸島 / スタンリー', lat: -51.69, lon: -57.86 },
    { name: 'Grytviken', query: 'Grytviken, GS', label: 'サウスジョージア島 / グリトビケン', lat: -54.28, lon: -36.51 },
    
    // 荒涼たる大地
    { name: 'Petropavlovsk', query: 'Petropavlovsk-Kamchatsky, RU', label: 'カムチャツカ半島 / ペトロパブロフスク', lat: 53.02, lon: 158.65 },
    { name: 'Vardo', query: 'Vardo, NO', label: 'バレンツ海 / ヴァルドー', lat: 70.33, lon: 30.96 },
    { name: 'Socotra', query: 'Hadibu, YE', label: 'インド洋の秘境 / ソコトラ島', lat: 12.65, lon: 54.02 },
    
    // 日本の最果て
    { name: 'Ogasawara', query: 'Ogasawara, JP', label: '太平洋 / 小笠原諸島', lat: 27.09, lon: 142.19 },
    { name: 'Nemuro', query: 'Nemuro, JP', label: 'オホーツク海 / 納沙布', lat: 43.33, lon: 145.58 },
    { name: 'Yonaguni', query: 'Yonaguni, JP', label: '国境の島 / 与那国', lat: 24.47, lon: 123 },
    
    // 荒ぶる海
    { name: 'Cape of Good Hope', query: 'Cape Town, ZA', label: '喜望峰 / ケープタウン', lat: -33.93, lon: 18.42 },
    // ブレスト（本土の港町）の代わりに、南太平洋の島へ
    { name: 'Cook Islands', query: 'Avarua, CK', label: '南太平洋 / クック諸島', lat: -21.21, lon: -159.77 },
    { name: 'St. John\'s', query: 'St. John\'s, CA', label: '霧の海 / セントジョンズ', lat: 47.56, lon: -52.71 }
  ]