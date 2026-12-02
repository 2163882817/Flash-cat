export interface WikiImage {file:string;url:string;path:string;sha256:string;sourceSha1:string|null;bytes:number;width:number;height:number}
export interface WikiSkill {category:string;name:string;description:string;energy:string|null;attribute:string|null;power:string|null;image:WikiImage|null}
export interface WikiRecord {
  id:string;name:string;sourceUrl:string;attributes:string[];stage:number|null;type:string|null;acquisition:string|null;
  stats?:{attack:number|null;defense:number|null;health:number|null;work:number|null};jobs?:string[];
  matchups?:{strongAgainst:string;resistedBy:string;weakAgainst:string;resists:string};
  thumbnail:WikiImage|null;portrait?:WikiImage|null;skills?:WikiSkill[];evolutions?:{image:WikiImage;nextLevel:number|null}[];
  pageId:number|null;revision:number|null;sourceUpdatedAt:string|null;detailAvailable:boolean;retired:boolean;
}
export interface WikiCatalog {schemaVersion:1;sourceUrl:string;catalogRevision:number;checkedAt:string;entries:WikiRecord[];assets:Record<string,WikiImage>}
