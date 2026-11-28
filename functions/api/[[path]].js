import { routeRooms } from '../../src/room-api.mjs';

export const onRequest = ({request,env}) => routeRooms(request,env);
